/**
 * Inline code copies itself (1.4.22), in the app: a step's text and a
 * decision's options. markdown-copy.test.tsx tests Markdown alone.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import {
  card,
  clickStep,
  fakeApi,
  locales,
  makeRunbook,
  openRunbook,
  useRenderedApp,
} from "./helpers";

useRenderedApp();

afterEach(() => {
  vi.restoreAllMocks();
});

function clipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: spy },
    configurable: true,
  });
  return spy;
}

const copyCodes = (root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>("[data-copy-code]"),
];

describe("inline code copies itself in the app (1.4.22)", () => {
  it("copies inline code in a step's body and expect", async () => {
    const writeText = clipboard(async () => {});
    const runbook = makeRunbook(
      [
        clickStep({
          id: 1,
          title: "Check the file",
          body: "Open `{{path}}` on the host.",
          expect: "It says `ok`.",
        }),
      ],
      {
        title: "Files",
        values: { path: "/srv/app/.env" },
        effectiveValues: [
          { name: "path", value: "/srv/app/.env", source: "author" },
        ],
        nextStepId: 1,
      },
    );
    await openRunbook(fakeApi({ detail: runbook }), {
      title: "Files",
      shows: "Check the file",
    });
    const codes = copyCodes(card(1));
    expect(codes.map((code) => code.textContent)).toEqual([
      "/srv/app/.env",
      "ok",
    ]);
    expect(codes[0].title).toBe(locales.markdown.copyTitle);
    expect(codes[0].getAttribute("aria-label")).toBe(
      locales.markdown.copyLabel.replace("{{text}}", "/srv/app/.env"),
    );
    await act(async () => {
      fireEvent.click(codes[0]);
    });
    expect(writeText).toHaveBeenCalledWith("/srv/app/.env");
    expect(card(1).querySelector('[role="status"]')!.textContent).toBe(
      locales.step.copied,
    );
  });

  it("copies from a decision option's text without picking the option", async () => {
    const writeText = clipboard(async () => {});
    const runbook = makeRunbook(
      [
        clickStep({
          id: 1,
          title: "Which way?",
          decision: {
            options: [
              {
                id: "retry",
                label: "Try again",
                description: "Runs `make retry`.",
              },
              { id: "stop", label: "Stop here", description: null },
            ],
            multiple: false,
            min: 1,
            max: 1,
            value: "path",
          },
        }),
      ],
      { title: "Release", nextStepId: 1 },
    );
    await openRunbook(fakeApi({ detail: runbook }), {
      title: "Release",
      shows: "Which way?",
    });
    const [code] = copyCodes(card(1));
    await act(async () => {
      fireEvent.click(code);
    });
    expect(writeText).toHaveBeenCalledWith("make retry");
    const radios = card(1).querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    );
    expect([...radios].map((radio) => radio.checked)).toEqual([false, false]);
  });
});
