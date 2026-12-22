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
 * Run's end, which it writes through ownWork (BUG-031). A sequence holds
 * the person's rights with holdActing, which takes a new token every 5
 * minutes, and writes its own records through ownWork (BUG-033).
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

/**
 * How long Runbooks uses one grant of a person's rights before it takes a
 * new one (BUG-033). Core's token lasts 10 minutes; a new one is taken
 * while the old one still has 5.
 */
export const RENEW_MS = 5 * 60 * 1000;

/** The person's rights, held for work longer than one token (BUG-033). */
export interface Acting {
  /** Runs `fn` as the person, with the newest grant. */
  run<T>(fn: () => Promise<T>): Promise<T>;
  /** Lets the grant go: the work is over. */
  end(): void;
}

interface Grant {
  enter: <R>(fn: () => R) => R;
  release: () => void;
}

/**
 * One keepActing call held open: its token lives while the callback has
 * not returned, so `enter` runs work in it until `release`.
 */
function grant(ctx: PluginContext, userId: string): Promise<Grant> {
  return new Promise((resolve, reject) => {
    keepActing(
      ctx,
      userId,
      () =>
        new Promise<void>((release) => {
          resolve({
            enter: AsyncLocalStorage.snapshot(),
            release: () => release(),
          });
        }),
    ).catch(reject);
  });
}

/**
 * Holds the person's rights for work that can outlive one token: a
 * sequence that waits up to 2 hours (BUG-033). Under plugin API 2 each
 * call into the plugin gets a token of 10 minutes; ctx.asUser for the same
 * person, called with a token that is still valid, gives a new one with
 * the same session and scopes (core keeps them when the person does not
 * change). Every RENEW_MS this takes a new grant from inside the newest
 * one and lets the old one go, until `end`.
 *
 * It gives no wider right than the person had: the same person, core's
 * checks on each call, and only for the work that took it. A new grant
 * that core refuses (the token ended, Termix was asleep) leaves the old
 * one, and the person's next call then fails as it would have.
 */
export async function holdActing(
  ctx: PluginContext,
  userId: string,
): Promise<Acting> {
  let current = await grant(ctx, userId);
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const renew = async () => {
    timer = null;
    try {
      const next = await current.enter(() => grant(ctx, userId));
      if (ended) {
        next.release();
        return;
      }
      const old = current;
      current = next;
      old.release();
    } catch (error) {
      ctx.log.warn(
        `the rights of ${userId} for a run could not be renewed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!ended) timer = setTimeout(() => void renew(), RENEW_MS);
  };
  timer = setTimeout(() => void renew(), RENEW_MS);
  return {
    run: (fn) => current.enter(fn),
    end: () => {
      ended = true;
      if (timer) clearTimeout(timer);
      current.release();
    },
  };
}
