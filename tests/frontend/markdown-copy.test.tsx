/**
 * Inline code copies itself (1.4.22), in Markdown rendered alone. This file
 * never renders the app: once a test file has, SDK hooks such as
 * useTranslation work only inside the plugin's own components. Rendered
 * alone, Markdown has no locales and t() gives the key; inline-copy.test.tsx
 * reads the English text in the app.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { Markdown } from "../../src/frontend/ui/Markdown";
import { fillMarkdown } from "../../src/shared/fill";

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

describe("inline code copies itself (1.4.22)", () => {
  it("copies the exact text on a click and says Copied for a moment", async () => {
    const writeText = clipboard(async () => {});
    const { container } = render(
      <Markdown source={"Open `/etc/app/ x.conf ` and `a\\b`."} />,
    );
    const [path, slash] = copyCodes(container);
    expect(path.getAttribute("role")).toBe("button");
    expect(path.tabIndex).toBe(0);
    expect(path.title).toBe("markdown.copyTitle");
    expect(path.getAttribute("aria-label")).toBe("markdown.copyLabel");
    expect(path.className).toContain("cursor-pointer");

    fireEvent.click(path);
    expect(writeText).toHaveBeenCalledWith("/etc/app/ x.conf ");
    await waitFor(() =>
      expect(container.querySelector('[role="status"]')?.textContent).toBe(
        "step.copied",
      ),
    );
    await waitFor(
      () => expect(container.querySelector('[role="status"]')).toBeNull(),
      { timeout: 2000 },
    );

    await act(async () => {
      fireEvent.click(slash);
    });
    expect(writeText).toHaveBeenLastCalledWith("a\\b");
  });

  it("copies on Enter and Space, and not on other keys", async () => {
    const writeText = clipboard(async () => {});
    const { container } = render(<Markdown source="Run `uptime`." />);
    const [code] = copyCodes(container);
    fireEvent.keyDown(code, { key: "a" });
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.keyDown(code, { key: "Enter" });
    fireEvent.keyDown(code, { key: " " });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenCalledWith("uptime");
    await waitFor(() =>
      expect(container.querySelector('[role="status"]')).not.toBeNull(),
    );
  });

  it("shows a toast when the copy fails, and when there is no clipboard", async () => {
    const error = vi.spyOn(toast, "error");
    clipboard(async () => {
      throw new Error("denied");
    });
    const { container } = render(<Markdown source="`x`" />);
    fireEvent.click(copyCodes(container)[0]);
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith("markdown.copyFailed"),
    );
    expect(container.querySelector('[role="status"]')).toBeNull();

    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    fireEvent.click(copyCodes(container)[0]);
    await waitFor(() => expect(error).toHaveBeenCalledTimes(2));
  });

  it("keeps a link a link, and code blocks keep their Copy button", async () => {
    const writeText = clipboard(async () => {});
    const { container } = render(
      <Markdown
        source={
          "See [`docs/x.md`](https://e.example/x) and `here`.\n\n```\nls -la\n```\n\n```sh\necho hi\n```"
        }
        copyCode
      />,
    );
    const link = container.querySelector("a")!;
    expect(link.querySelector("code")).not.toBeNull();
    expect(link.querySelector("[data-copy-code]")).toBeNull();
    expect(container.querySelector("pre [data-copy-code]")).toBeNull();
    expect(copyCodes(container).map((code) => code.textContent)).toEqual([
      "here",
    ]);
    expect(
      container.querySelectorAll("[data-code-block] [data-copy]"),
    ).toHaveLength(2);
    await act(async () => {
      fireEvent.click(
        container.querySelector("[data-code-block] [data-copy]")!,
      );
    });
    expect(writeText).toHaveBeenCalledWith("ls -la");
  });
});

describe("escaped values render as the same characters", () => {
  // From text-values.test.tsx, which renders the app.
  it("shows a backtick value in a code span and a fence exactly", async () => {
    const writeText = clipboard(async () => {});
    const value = "a`b``c ```";
    const inline = fillMarkdown("`{{v}}`", { v: value }).text;
    const fenced = fillMarkdown("```\n{{v}}\n```", { v: "x\n```\ny" }).text;
    const { container } = render(
      <>
        <Markdown source={inline} />
        <Markdown source={fenced} />
      </>,
    );
    const codes = container.querySelectorAll("code");
    expect(codes[0].textContent).toBe(value);
    expect(codes[1].textContent).toBe("x\n```\ny\n");
    await act(async () => {
      fireEvent.click(codes[0]);
    });
    expect(writeText).toHaveBeenCalledWith(value);
  });
});
