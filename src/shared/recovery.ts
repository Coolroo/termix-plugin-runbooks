/**
 * Recovery steps (1.4.24): a way back, such as undoing a change after a
 * failed step. A recovery step is never the next step: Next, the bar and
 * the progress pass over it, and it never holds up a later step. It shows
 * folded in its own striped box, and a person arms it with a question that
 * shows its reason before its buttons appear; the server refuses a start
 * that was not armed (409 recovery).
 *
 * The field as an author writes it: `"recovery": { "reason": "..." }`, on
 * any kind of person step. Shared by the server and the page.
 */

import { isOneLine } from "./names.js";

export const MAX_RECOVERY_REASON = 300;

export interface RecoverySpec {
  /** When and why to use it, in one line: the arm question shows it. */
  reason: string;
}

/**
 * Words in a title that say a step is a way back (the preflight's rule,
 * T-053): such a step should be a recovery step.
 */
export const RECOVERY_TITLE =
  /\b(?:way[\s-]+back|roll[\s-]*back|recover(?:y|ies)?)\b/i;

function fail(message: string): never {
  throw new Error(message);
}

/** A recovery field as an author wrote it, checked. Throws a message. */
export function parseRecovery(raw: unknown): RecoverySpec {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    fail("recovery must be an object { reason }");
  }
  const { reason, ...rest } = raw as Record<string, unknown>;
  const unknown = Object.keys(rest)[0];
  if (unknown !== undefined) fail(`recovery has an unknown field "${unknown}"`);
  if (typeof reason !== "string" || reason.trim() === "") {
    fail(
      "recovery.reason must say when and why to use this way back, in one line",
    );
  }
  const text = reason.trim();
  if (text.length > MAX_RECOVERY_REASON) {
    fail(`recovery.reason must be at most ${MAX_RECOVERY_REASON} characters`);
  }
  if (!isOneLine(text)) fail("recovery.reason must be one line");
  return { reason: text };
}

/** Whether a step is a recovery step. */
export function isRecoveryStep(step: { recovery?: unknown }): boolean {
  return Boolean(step.recovery);
}

/**
 * A recovery step that is still pending stands aside (1.4.24): it is not
 * the next step, it holds up no later step and the progress leaves it out.
 * Once it ran (done or failed) it counts as any step does.
 */
export function standsAside(step: {
  recovery?: unknown;
  status: string;
}): boolean {
  return isRecoveryStep(step) && step.status === "pending";
}
