import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import {
  createRunbookLink,
  parseRunbookId,
  PENDING_MS,
  rememberRunbook,
  takePendingRunbook,
} from "../../src/frontend/runbooks/deep-link";
import * as plugin from "../../src/frontend/index";
import { locales, makeRunbook, manifest, useRenderedApp } from "./helpers";

const renderApp = useRenderedApp();
const PENDING_KEY = "termix-runbooks:open-runbook";

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
});

const runbook = makeRunbook([], {
  id: 12,
  title: "Rotate logs",
  revision: 1,
  progress: { done: 0, failed: 0, total: 0, notNeeded: 0 },
  summary: "Rotate the **logs**.",
});

/**
 * Renders the full-screen view as Termix does, inside the plugin's scope:
 * the test host has no standalone renderer, so the view is registered as
 * a test tab under a manifest that declares it.
 */
async function renderLink(client: unknown, id: string) {
  const rendered = await renderApp(client, {
    manifest: {
      ...manifest,
      contributes: {
        ...manifest.contributes,
        tabs: [
          ...(manifest.contributes?.tabs ?? []),
          { id: "link-test", titleKey: "tab.title" },
        ],
      },
    },
  } as never);
  const RunbookLink = createRunbookLink(rendered.app);
  rendered.app.registerTab("link-test", () => (
    <RunbookLink
      view="runbook"
      params={new URLSearchParams({ view: "runbook", id })}
    />
  ));
  const view = rendered.renderTab("link-test");
  // The page has read GET /address once its button links to the app.
  await waitFor(() => expect(document.querySelector("a[href]")).not.toBeNull());
  return view;
}

function api(found = true) {
  return {
    get: vi.fn(async (url: string) => {
      if (url === "/runbooks") return { data: [runbook] };
      if (found && url === "/runbooks/12") return { data: runbook };
      if (url === "/address") {
        return {
          data: {
            termix: "https://termix.example",
            agentApi: "https://termix.example/plugin-api/runbooks",
          },
        };
      }
      throw { response: { status: 404, data: { error: "runbook not found" } } };
    }),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
}

describe("runbook links", () => {
  it("takes only positive integer ids", () => {
    expect(parseRunbookId("12")).toBe(12);
    expect(parseRunbookId(12)).toBe(12);
    for (const bad of [
      "abc",
      "0",
      "-1",
      "1.5",
      "",
      "012",
      "1e3",
      " 1",
      "99999999999999999",
      null,
      undefined,
      0,
      2.5,
    ]) {
      expect(parseRunbookId(bad)).toBeNull();
    }
  });

  it("shows which runbook, with no steps, and notes it only on Open in Termix", async () => {
    const client = api();
    await renderLink(client, "12");
    expect(await screen.findByText("Rotate logs")).toBeTruthy();
    expect(screen.getByText("Runbook 12")).toBeTruthy();
    expect(screen.getByText(locales.link.opensInApp)).toBeTruthy();
    // One plain read for the title; the runbook itself is not shown (1.4.19).
    expect(
      client.get.mock.calls.filter(([url]) => url === "/runbooks/12"),
    ).toHaveLength(1);
    expect(screen.queryByText("logs", { selector: "strong" })).toBeNull();
    // Nothing is noted until the person asks for the app.
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    const open = await screen.findByText(locales.link.openInTermix);
    expect(open.getAttribute("href")).toBe("https://termix.example/");
    expect(open.getAttribute("target")).toBe("_blank");
    fireEvent.click(open);
    expect(JSON.parse(localStorage.getItem(PENDING_KEY)!)).toMatchObject({
      id: 12,
      at: expect.any(Number),
    });
  });

  it("says so for a bad id, offers Back to Termix, and notes nothing", async () => {
    for (const id of ["abc", "-3", "0", "4.2"]) {
      const client = api();
      await renderLink(client, id);
      expect(
        screen.getByText(
          `Runbook ${id} does not exist or is not available to you.`,
        ),
      ).toBeTruthy();
      expect(screen.queryByText(locales.link.openInTermix)).toBeNull();
      fireEvent.click(await screen.findByText(locales.link.backToTermix));
      cleanup();
    }
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("says so for a runbook the server does not give, offers Back to Termix, and notes nothing", async () => {
    await renderLink(api(false), "12");
    expect(
      await screen.findByText(
        "Runbook 12 does not exist or is not available to you.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(locales.link.opensInApp)).toBeNull();
    expect(screen.queryByText(locales.link.openInTermix)).toBeNull();
    fireEvent.click(await screen.findByText(locales.link.backToTermix));
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("still offers the app when the title cannot be read", async () => {
    const client = api();
    client.get.mockImplementation(async (url: string) => {
      if (url === "/address") {
        return {
          data: {
            termix: "https://termix.example",
            agentApi: "https://termix.example/plugin-api/runbooks",
          },
        };
      }
      throw { response: { status: 500, data: {} } };
    });
    await renderLink(client, "12");
    expect(await screen.findByText("Runbook 12")).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByText(locales.link.openInTermix).getAttribute("href"),
      ).toBe("https://termix.example/"),
    );
    fireEvent.click(screen.getByText(locales.link.openInTermix));
    expect(JSON.parse(localStorage.getItem(PENDING_KEY)!)).toMatchObject({
      id: 12,
    });
  });

  it("opens the Runbooks tab on the noted runbook once the shell is ready", async () => {
    rememberRunbook(12);
    const rendered = await renderApp(undefined, { ready: true });
    const opens = rendered.shellCalls.filter((c) => c.method === "openTab");
    expect(opens).toHaveLength(1);
    expect(opens[0].args[0]).toBeNull();
    expect(opens[0].args[1]).toBe("runbooks");
    expect(opens[0].args[2]).toMatchObject({
      data: { runbookId: 12, requestedAt: expect.any(Number) },
    });
    // Used once.
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("opens nothing for a bad or stale note", async () => {
    for (const stored of [
      "12",
      "12; drop",
      JSON.stringify({ id: "12; drop", at: Date.now() }),
      JSON.stringify({ id: 12, at: Date.now() - PENDING_MS - 1 }),
      JSON.stringify({ id: 12, at: Date.now() + 10 * 60_000 }),
      JSON.stringify({ id: 12 }),
    ]) {
      localStorage.setItem(PENDING_KEY, stored);
      expect(takePendingRunbook()).toBeNull();
      expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    }
    localStorage.setItem(PENDING_KEY, "12; drop");
    const rendered = await renderApp(undefined, { ready: true });
    expect(rendered.shellCalls.some((c) => c.method === "openTab")).toBe(false);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("shows the linked runbook in the tab", async () => {
    const client = api();
    const rendered = await renderApp(client);
    rendered.renderTab("runbooks", {
      tab: {
        id: "runbooks",
        type: "runbooks",
        label: "Runbooks",
        data: { runbookId: 12, requestedAt: 1 },
      },
    });
    expect(
      await screen.findByText("logs", { selector: "strong" }),
    ).toBeTruthy();
    expect(client.get).toHaveBeenCalledWith("/runbooks/12");
  });

  it("registers the link as an app view, and keeps the link page", () => {
    const registerTab = vi.fn();
    plugin.activate({
      registerRailItem: vi.fn(),
      registerTab,
      registerSettingsComponent: vi.fn(),
      t: (key: string) => key,
      frame: { role: "view" },
    } as never);
    expect(registerTab).toHaveBeenCalledWith(
      "runbooks",
      expect.any(Function),
      expect.objectContaining({
        appViews: ["runbook"],
        standalone: expect.any(Function),
        standaloneViews: ["runbook"],
      }),
    );
  });

  it("shows the runbook a link opened the app on", async () => {
    const error = vi.spyOn(toast, "error");
    const client = api();
    const rendered = await renderApp(client);
    rendered.renderTab("runbooks", {
      tab: {
        id: "runbooks",
        type: "runbooks",
        label: "Runbooks",
        data: { viewLink: { view: "runbook", params: { id: "12" } } },
      },
    });
    expect(
      await screen.findByText("logs", { selector: "strong" }),
    ).toBeTruthy();
    expect(client.get).toHaveBeenCalledWith("/runbooks/12");
    expect(error).not.toHaveBeenCalled();
  });

  it("shows the list, with the reason, for a link with a bad id or none", async () => {
    for (const params of [
      { id: "abc" },
      { id: "0" },
      { id: "12; drop" },
      {},
    ] as Record<string, string>[]) {
      const error = vi.spyOn(toast, "error");
      const client = api();
      const rendered = await renderApp(client);
      rendered.renderTab("runbooks", {
        tab: {
          id: "runbooks",
          type: "runbooks",
          label: "Runbooks",
          data: { viewLink: { view: "runbook", params } },
        },
      });
      expect(await screen.findByText("Rotate logs")).toBeTruthy();
      expect(error).toHaveBeenCalledWith(
        `Runbook ${params.id ?? ""} does not exist or is not available to you.`,
      );
      expect(
        client.get.mock.calls.some(([url]) => url.startsWith("/runbooks/")),
      ).toBe(false);
      cleanup();
      error.mockRestore();
    }
  });

  it("falls back to the list when a linked runbook is not there", async () => {
    const error = vi.spyOn(toast, "error");
    const client = api(false);
    const rendered = await renderApp(client);
    rendered.renderTab("runbooks", {
      tab: {
        id: "runbooks",
        type: "runbooks",
        label: "Runbooks",
        data: { viewLink: { view: "runbook", params: { id: "13" } } },
      },
    });
    expect(await screen.findByText("Rotate logs")).toBeTruthy();
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "Runbook 13 does not exist or is not available to you.",
      ),
    );
  });

  it("leaves the list alone for another view's link", async () => {
    const error = vi.spyOn(toast, "error");
    const client = api();
    const rendered = await renderApp(client);
    rendered.renderTab("runbooks", {
      tab: {
        id: "runbooks",
        type: "runbooks",
        label: "Runbooks",
        data: { viewLink: { view: "other", params: { id: "12" } } },
      },
    });
    expect(await screen.findByText("Rotate logs")).toBeTruthy();
    expect(client.get).not.toHaveBeenCalledWith("/runbooks/12");
    expect(error).not.toHaveBeenCalled();
  });

  it("falls back to the list when the runbook is not there", async () => {
    const error = vi.spyOn(toast, "error");
    const client = api(false);
    const rendered = await renderApp(client);
    rendered.renderTab("runbooks", {
      tab: {
        id: "runbooks",
        type: "runbooks",
        label: "Runbooks",
        data: { runbookId: 12, requestedAt: 2 },
      },
    });
    // The list shows instead, with the reason.
    expect(await screen.findByText("Rotate logs")).toBeTruthy();
    expect(error).toHaveBeenCalledWith(
      "Runbook 12 does not exist or is not available to you.",
    );
  });
});
