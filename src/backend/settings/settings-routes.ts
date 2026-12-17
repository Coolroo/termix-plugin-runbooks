/**
 * Settings steps (1.4.15) on the person side. The server never writes a
 * plugin's settings: Apply opens a run for exactly the request the card
 * showed, the person's own browser writes it to Termix core with their
 * session, and then ends the run with what core answered. "I set them"
 * records a run the person did in Termix's own screen. The gates every
 * step has apply when the run opens (revision, the request's hash, order,
 * wait, when, the repeat guard).
 */

import type { Router } from "express";
import { InputError } from "../core/errors.js";
import { body, wrap } from "../core/http.js";
import { optionalText, parseOutcome } from "../core/parse.js";
import { now } from "../runbooks/store/store.js";
import { pathId, type PersonKit } from "../runbooks/person-kit.js";
import type { StepRow } from "../runbooks/store/types.js";
import {
  blockingProblem,
  conditionProblem,
  requireActionable,
  requireRevision,
  requireValues,
  staleProblem,
  waitProblem,
} from "../runbooks/gates.js";
import { notNeededIds } from "../conditions/conditions.js";
import { createRunner } from "../running/runner.js";
import { stepLabel } from "../../shared/steps.js";
import type { RepeatConflict, SettingsChecked } from "../../shared/api.js";
import {
  maskKeys,
  reportedValuesProblem,
  settingsCommand,
  settingsOutput,
  type JsonValue,
  type SettingsResult,
  type SettingsSpec,
} from "../../shared/settings.js";
import { resolveSettings } from "./settings.js";

const REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Core's words the page reports: per key, and for the whole write. */
const MAX_KEY_ERROR = 500;
const MAX_ERROR = 2000;

/** The settings step's field, or 400. */
function settingsOf(step: StepRow): SettingsSpec {
  if (!step.settings) {
    throw new InputError("this step is not a settings step", 400, {
      code: "not-settings-step",
    });
  }
  return step.settings;
}

/** "runbook 12 step 3": the step as audit lines name it. */
const ref = (step: StepRow) =>
  `runbook ${step.runbookId} step ${stepLabel(step)}`;

/** Values the page reports for the step's keys, checked; null if none. */
function reported(
  value: unknown,
  keys: string[],
  field: string,
): Record<string, JsonValue> | null {
  if (value === undefined || value === null) return null;
  const problem = reportedValuesProblem(value, keys, field);
  if (problem) throw new InputError(problem);
  return value as Record<string, JsonValue>;
}

/**
 * The step's keys of secret or custom fields, as the page read the
 * plugin's fields: their values are never kept. Empty if none.
 */
function reportedHiddenKeys(value: unknown, keys: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (
    !Array.isArray(value) ||
    value.some((key) => typeof key !== "string" || !keys.includes(key))
  ) {
    throw new InputError("hiddenKeys must list keys the step changes");
  }
  return [...new Set(value as string[])];
}

/** Core's per-key refusals, as the page reports them; null if none. */
function reportedErrors(
  value: unknown,
  keys: string[],
): Record<string, string> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new InputError("errors must be an object of keys and messages");
  }
  const out: Record<string, string> = {};
  for (const [key, message] of Object.entries(value)) {
    // Core may name a key the request did not send: kept only for ours.
    if (!keys.includes(key)) continue;
    if (typeof message !== "string") {
      throw new InputError(`errors.${key} must be a string`);
    }
    out[key] = message.slice(0, MAX_KEY_ERROR);
  }
  return Object.keys(out).length ? out : null;
}

export function registerSettingsRoutes(router: Router, kit: PersonKit): void {
  const {
    store,
    actor,
    act,
    claim,
    showRunbook,
    shownRun,
    bundleFor,
    stepContext,
    runSummary,
    auditSkippedWait,
    auditNotNeeded,
    audit,
  } = kit;
  const { finishRun } = createRunner(kit);

  /** Ends a settings run with what the page reported, and the step. */
  async function finish(
    runId: number,
    step: StepRow,
    outcome: "done" | "failed",
    result: SettingsResult,
    error: string | null,
  ) {
    const output = settingsOutput(result);
    return finishRun(
      runId,
      step,
      outcome,
      output,
      { stdout: output, error, settings: result },
      { by: actor(), reason: "exit" },
    );
  }

  /**
   * @openapi
   * /plugin-api/runbooks/steps/{id}/settings:
   *   post:
   *     summary: Open a settings step's run, before the browser writes it
   *     description: >
   *       1.4.15. Body { revision, settingsHash, before?, hiddenKeys?,
   *       manual?, check?, confirmRepeat?, outOfOrder?, waitAnyway?,
   *       conditionAnyway? }. hiddenKeys names the step's keys of secret
   *       or custom fields: their values are never kept.
   *       With check true (1.4.23) every gate is checked and the answer is
   *       { ok: true } with no run: the page asks Termix's own prompt
   *       (app.requestSettingsChange) only after the gates, and opens the
   *       run with the same flags once core answered. A cancel in core's
   *       prompt then leaves no run.
   *       settingsHash is the step's as the person saw it: the plugin, the
   *       scope and the filled values (409 stale when they changed).
   *       before holds the requested keys' values the page read from core.
   *       Answers { run } in status awaiting-output: the person's browser
   *       then writes the values to Termix core with their own session and
   *       ends the run (steps/{id}/settings/end). With manual true (the
   *       person set them in Termix's own screen), the run ends done at
   *       once. Runbooks never writes the settings. A person only.
   *     tags: [Runbooks]
   *     responses:
   *       200: { description: "{ run }, or { ok: true } for a check" }
   *       400: { description: Not a settings step, or a value it may not use }
   *       409: { description: Stale, missing values, not needed, out of order, wait, repeat or running }
   */
  router.post(
    "/steps/:id/settings",
    ...act,
    wrap(async (req) => {
      const release = claim(pathId(req));
      try {
        const { step, bundle } = await stepContext(pathId(req));
        requireActionable(step, bundle);
        const spec = settingsOf(step);
        const input = body(req);
        requireRevision(step, input);
        const runs = bundle.runsByStep.get(step.id) ?? [];
        if (runs.some((run) => run.status === "awaiting-output")) {
          throw new InputError(
            "this step's last Apply did not report back: say how it went first",
            409,
            { code: "running" },
          );
        }
        const resolved = resolveSettings(step, bundle);
        requireValues(resolved.missing);
        // A hidden value or a secret, known since the step was written.
        if (resolved.problem) {
          throw new InputError(resolved.problem, 400, { code: "hidden-value" });
        }
        if (input.settingsHash !== resolved.hash) throw staleProblem();
        const manual = input.manual === true;
        const keys = Object.keys(resolved.values);
        const before = manual ? null : reported(input.before, keys, "before");
        const hiddenKeys = reportedHiddenKeys(input.hiddenKeys, keys);
        const condition = conditionProblem(
          step,
          bundle,
          input.conditionAnyway === true,
          // 1.4.24: a recovery step runs only from an armed card.
          input.confirmRecovery === true,
        );
        if (condition.problem) throw condition.problem;
        if (input.outOfOrder !== true) {
          const blocking = blockingProblem(
            step,
            bundle.steps,
            "",
            notNeededIds(bundle.conditions),
          );
          if (blocking) throw blocking;
        }
        const wait = waitProblem(step, bundle, input.waitAnyway === true);
        if (wait.problem) throw wait.problem;
        if (input.confirmRepeat !== true) {
          const sameStep = runs[0];
          const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString();
          const recent =
            sameStep ?? (await store.lastRunOfHash(resolved.hash!, since));
          if (recent) {
            throw new InputError(
              sameStep
                ? "this step already ran"
                : "the same settings were applied in the last 24 hours",
              409,
              {
                code: "repeat",
                repeat: runSummary(recent, Boolean(sameStep)),
              } satisfies RepeatConflict,
            );
          }
        }
        // Only the gates: the run opens once core's prompt answered.
        if (input.check === true && !manual) {
          return { ok: true } satisfies SettingsChecked;
        }
        await auditSkippedWait(req, step, wait.skippedSeconds);
        await auditNotNeeded(req, step, condition.overridden);
        const result: SettingsResult = {
          plugin: spec.plugin,
          scope: spec.scope,
          keys,
          // A secret or custom field's values are never kept.
          asked: maskKeys(resolved.values, hiddenKeys),
          before: maskKeys(before, hiddenKeys),
          after: null,
          errors: null,
          status: null,
          manual,
          ...(hiddenKeys.length ? { hiddenKeys } : {}),
        };
        const runId = await store.insertRun({
          stepId: step.id,
          runbookId: step.runbookId,
          mode: "settings",
          status: "awaiting-output",
          hostId: null,
          command: settingsCommand(spec, keys),
          commandHash: resolved.hash!,
          userId: actor(),
          startedAt: now(),
          startedEarlySeconds: wait.skippedSeconds,
          settings: result,
        });
        await store.touchRunbook(step.runbookId);
        await store.persist();
        if (manual) await finish(runId, step, "done", result, null);
        await audit(
          req,
          "runbooks_step_settings",
          step,
          `${ref(step)}: ${settingsCommand(spec, keys)} ${
            manual ? "set by hand" : "applying"
          }`,
          true,
        );
        return { run: await shownRun(runId) };
      } finally {
        release();
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/runbooks/steps/{id}/settings/end:
   *   post:
   *     summary: Say how a settings step's write went
   *     description: >
   *       1.4.15. Body { runId, outcome: done|failed, status?, after?,
   *       errors?, error? }: what Termix core answered the person's
   *       browser. after holds the requested keys' values core answered;
   *       errors its words for each refused key; status its HTTP status.
   *       Ends the run and the step; its output is one line per key. The
   *       run is the browser's report: core's own audit log has the write
   *       (update_plugin_settings, keys only). A person only.
   *     tags: [Runbooks]
   *     responses:
   *       200: { description: The runbook }
   *       409: { description: That run is not waiting for its report }
   */
  router.post(
    "/steps/:id/settings/end",
    ...act,
    wrap(async (req) => {
      const release = claim(pathId(req));
      try {
        const { step, bundle } = await stepContext(pathId(req));
        requireActionable(step, bundle);
        settingsOf(step);
        const input = body(req);
        const outcome = parseOutcome(input.outcome);
        const open = (bundle.runsByStep.get(step.id) ?? []).find(
          (run) =>
            run.id === input.runId &&
            run.mode === "settings" &&
            run.status === "awaiting-output",
        );
        if (!open?.settings) {
          throw new InputError(
            "that run is not waiting for a report on this step",
            409,
            { code: "not-running" },
          );
        }
        const keys = open.settings.keys;
        const status = input.status ?? null;
        if (
          status !== null &&
          (!Number.isInteger(status) ||
            (status as number) < 100 ||
            (status as number) > 599)
        ) {
          throw new InputError("status must be an HTTP status or null");
        }
        const error =
          optionalText(input.error, "error", MAX_ERROR)?.trim() || null;
        const result: SettingsResult = {
          ...open.settings,
          after: maskKeys(
            reported(input.after, keys, "after"),
            open.settings.hiddenKeys,
          ),
          errors: reportedErrors(input.errors, keys),
          status: status as number | null,
        };
        const ended = await finish(open.id, step, outcome, result, error);
        await audit(
          req,
          "runbooks_step_settings",
          step,
          `${ref(step)}: ${open.command}: ${ended.final}${
            status !== null ? ` (HTTP ${status})` : ""
          }`,
          ended.final === "done",
          error ?? undefined,
        );
        return showRunbook(await bundleFor(step.runbookId));
      } finally {
        release();
      }
    }),
  );
}
