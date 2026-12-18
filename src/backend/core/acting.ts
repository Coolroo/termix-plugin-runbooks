/**
 * Work that goes on after a request's answer, as the person who asked
 * (1.4.18): a Run's command and its record, a sequence's items, a VM step.
 *
 * Under plugin API 2 every ctx call carries the token of the call it came
 * from, and a request's token ends 30 seconds after the answer
 * (REQUEST_TOKEN_GRACE_MS). Work started inside the request and still going
 * after that fails with "This plugin call has no valid actor". Started
 * through ctx.asUser for the same person instead, core hands it a token of
 * its own (a callback's, 10 minutes) and needs no capability for it, since
 * the person does not change. Under plugin API 1 it only runs `fn`.
 *
 * This is the one place Runbooks calls ctx.asUser, and only for the person
 * acting now: it never acts as anyone else (T-032, no users:impersonate).
 *
 * The token still ends 10 minutes after the work starts: what a run records
 * later than that is lost (docs/security.md, "Plugin API 2"), except a
 * Run's end, which it writes through ownWork (BUG-031).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";

/** Runs a function in the context activate ran in; null before activate. */
let own: (<R>(fn: () => R) => R) | null = null;

/**
 * Keeps the context activate runs in, with no person (BUG-031). Core
 * activates a plugin with no actor; where an actor is set anyway, nothing
 * is kept and ownWork runs as the caller.
 */
export function keepOwnContext(ctx: PluginContext): void {
  own =
    ctx.currentActor() === undefined &&
    typeof AsyncLocalStorage.snapshot === "function"
      ? AsyncLocalStorage.snapshot()
      : null;
}

export function dropOwnContext(): void {
  own = null;
}

/**
 * Runbooks' own writes about work a person started (BUG-031): a run's end,
 * written to its own tables, which need no person. Under plugin API 2, work
 * started through keepActing has the person's rights for 10 minutes only;
 * a run that ends later (a step with a time limit of 10 minutes ends
 * after them) could then not write its end, and stayed running. Here its
 * ctx calls carry no person's token, as calls from activate or a timer do.
 */
export function ownWork<T>(fn: () => Promise<T>): Promise<T> {
  return own ? own(fn) : fn();
}

export function keepActing<T>(
  ctx: PluginContext,
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!userId || ctx.currentActor() !== userId) {
    return Promise.reject(
      new Error("Runbooks goes on only as the person acting now"),
    );
  }
  return ctx.asUser(userId, fn) as Promise<T>;
}
