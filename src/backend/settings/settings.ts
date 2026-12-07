/**
 * Settings steps (1.4.15) on the server: the values as Apply writes them,
 * the hash the person approves, and why Apply is refused before the
 * person's browser asks core. The server never writes a plugin's
 * settings; it keeps the run the browser reports.
 */

import type { StepRow } from "../runbooks/store/types.js";
import type { RunbookBundle } from "../runbooks/view.js";
import { agentMask } from "../agents/agent-mask.js";
import { secretSpec } from "../secrets/secret-view.js";
import { commandHash } from "../values/values.js";
import { valuesObject } from "../values/effective.js";
import { stepValueNames } from "../../shared/steps.js";
import {
  fillSettings,
  settingsReadProblem,
  stableJson,
  type JsonValue,
  type SettingsSpec,
} from "../../shared/settings.js";

/**
 * The request's identity: the plugin, the scope and the filled values.
 * The person approves it at Apply (a change gives 409 stale), and the
 * repeat guard asks before the same request again in 24 hours.
 */
export function settingsHash(
  spec: Pick<SettingsSpec, "plugin" | "scope">,
  values: Record<string, JsonValue>,
): string {
  return commandHash(
    0,
    `\0settings ${spec.plugin} ${spec.scope} ${stableJson(values)}`,
  );
}

/**
 * The names a settings step may not read now: the values of every step
 * hidden from agents (as the agent mask hides them, so a step that reads
 * hidden output counts too) and the runbook's secrets.
 */
export function blockedNames(bundle: Pick<RunbookBundle, "steps" | "runs">): {
  hidden: Set<string>;
  secrets: Set<string>;
} {
  const { hiddenSteps } = agentMask(bundle.steps, bundle.runs);
  const hidden = new Set(
    bundle.steps
      .filter((step) => hiddenSteps.has(step.id))
      .flatMap((step) => stepValueNames(step)),
  );
  const secrets = new Set(
    bundle.steps.flatMap((step) => [
      ...step.secretCaptures.map((capture) => capture.name),
      ...(secretSpec(step) ? [secretSpec(step)!.name] : []),
    ]),
  );
  return { hidden, secrets };
}

/** A settings step as Apply would write it now. */
export interface ResolvedSettings {
  values: Record<string, JsonValue>;
  /** Names with no value yet: Apply waits for them. */
  missing: string[];
  /** Null while a value is missing. */
  hash: string | null;
  /** Why Apply is refused whatever the person answers; null when not. */
  problem: string | null;
}

export function resolveSettings(
  step: Pick<StepRow, "settings">,
  bundle: Pick<RunbookBundle, "steps" | "runs" | "values">,
  blocked: ReturnType<typeof blockedNames> = blockedNames(bundle),
): ResolvedSettings {
  const spec = step.settings!;
  const filled = fillSettings(spec, valuesObject(bundle.values));
  return {
    values: filled.values,
    missing: filled.missing,
    hash: filled.missing.length ? null : settingsHash(spec, filled.values),
    problem: settingsReadProblem(spec, blocked.hidden, blocked.secrets),
  };
}
