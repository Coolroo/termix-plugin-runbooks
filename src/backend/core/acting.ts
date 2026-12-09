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
 * later than that is lost (docs/security.md, "Plugin API 2").
 */

import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";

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
