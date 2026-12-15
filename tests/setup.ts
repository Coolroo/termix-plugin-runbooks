/**
 * Every test's setup, after the SDK's (vitest.config.ts adds it).
 *
 * A test fails when it writes to console.error or console.warn and did not
 * say it would. React's act() warnings and failed requests land there, and
 * the Test step of a release stays clean only when a new one fails the run
 * (T-048). A test that expects one calls allowConsole(pattern) first, or
 * mocks console.error itself; an allowed line is not printed.
 * TRACE_CONSOLE=1 prints the stack that wrote each line no test allowed.
 *
 * In jsdom, core's GET /users/me (useCurrentUser) answers alice, the user
 * makeRun starts runs as. Without an answer the request fails and core logs
 * a Network Error.
 */

import { afterAll, afterEach } from "vitest";
import { format } from "node:util";

type Guard = { seen: string[]; allowed: RegExp[] };

const KEY = "__runbooksConsoleGuard";
const guard: Guard = ((globalThis as Record<string, unknown>)[KEY] ??= {
  seen: [],
  allowed: [],
}) as Guard;

/** Lets this test write console lines that match `pattern`. */
export function allowConsole(pattern: RegExp): void {
  guard.allowed.push(pattern);
}

for (const level of ["error", "warn"] as const) {
  const write = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    const text = format(...args);
    if (guard.allowed.some((pattern) => pattern.test(text))) return;
    guard.seen.push(`console.${level}: ${text.split("\n")[0]}`);
    if (process.env.TRACE_CONSOLE) write(new Error("where").stack);
    write(...args);
  };
}

/** Throws for console lines no test allowed, the first 5 named. */
export function check(when: string): void {
  const lines = guard.seen.splice(0);
  if (lines.length === 0) return;
  throw new Error(
    `${lines.length} unexpected console line(s) ${when}; fix the cause, ` +
      `or allowConsole(pattern) in a test that expects one:\n` +
      lines.slice(0, 5).join("\n"),
  );
}

afterEach(() => {
  guard.allowed.length = 0;
  check("in this test (or after the test before it)");
});

afterAll(() => check("after the last test of this file"));

if (typeof XMLHttpRequest !== "undefined") {
  const me = JSON.stringify({
    userId: "alice",
    username: "alice",
    is_admin: false,
  });
  const { open, send } = XMLHttpRequest.prototype;
  const targets = new WeakMap<XMLHttpRequest, string>();
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    const path = new URL(String(url), location.href).pathname;
    targets.set(this, `${method.toUpperCase()} ${path}`);
    return (open as (...args: unknown[]) => void).call(
      this,
      method,
      url,
      ...rest,
    );
  } as typeof open;
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    if (!/^GET (.*\/)?users\/me$/.test(targets.get(this) ?? "")) {
      return send.call(this, body);
    }
    const answer = {
      readyState: 4,
      status: 200,
      statusText: "OK",
      responseText: me,
      response: me,
      getAllResponseHeaders: () => "content-type: application/json\r\n",
    };
    for (const [name, value] of Object.entries(answer)) {
      Object.defineProperty(this, name, { value, configurable: true });
    }
    void Promise.resolve().then(() => {
      for (const type of ["readystatechange", "load", "loadend"]) {
        this.dispatchEvent(new Event(type));
      }
    });
  };
}
