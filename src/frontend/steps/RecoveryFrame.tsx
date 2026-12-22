/**
 * Recovery steps on the page (1.4.24): a way back is its own box, with a
 * black and red striped outline, never the next step. While its when rule
 * waits or does not hold, it is one line that says so. While it may be
 * used, the box shows the step with Arm under its reason (1.4.28, T-054:
 * no Show, no button at the far edge). Arm asks with the reason; for a
 * step with one action, its confirm runs the step or marks it done, and
 * any other step then shows its controls. A start without the question is
 * refused by the server (409 recovery). Once it ran, it is a step card in
 * the striped box.
 */

import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { Button, PluginIcon, cn } from "@termix-ssh/plugin-sdk/ui";
import { stepLabel } from "../../shared/steps";
import { useMode } from "../kinds/kinds";
import type { Step } from "../api-types";

/**
 * What a recovery step shows now: `hidden` while its rule waits (the step
 * it reads has not ended), `not-needed` while its rule does not hold (also
 * when a sub-step fixed the failure it reads), `ready` while it may be
 * used, and `ran` once it ran or ended: a card like any other.
 */
export type RecoveryLook = "hidden" | "not-needed" | "ready" | "ran";

export function recoveryLook(
  step: Pick<Step, "status" | "condition" | "runs">,
): RecoveryLook {
  if (step.status !== "pending" || step.runs.some((run) => run.running)) {
    return "ran";
  }
  const condition = step.condition;
  if (!condition) return "ready";
  if (condition.notNeeded) return "not-needed";
  return condition.state === "met" ? "ready" : "hidden";
}

/** The stripes' two colors, for each theme. */
const STRIPES = {
  light: { red: "#b91c1c", black: "#111111" },
  dark: { red: "#ef4444", black: "#000000" },
} as const;

/**
 * The striped outline: a 4 px border of black and red bands drawn under the
 * page's background, so the stripes show only in the border. Faded when
 * the step is not needed or waits.
 */
export function hazardStyle(
  mode: "light" | "dark",
  faded: boolean,
): CSSProperties {
  const { red, black } = STRIPES[mode];
  return {
    border: "4px solid transparent",
    background: `linear-gradient(var(--background), var(--background)) padding-box, repeating-linear-gradient(-45deg, ${red} 0 10px, ${black} 10px 20px) border-box`,
    // On a dark page the black bands need a red edge to read as a border.
    boxShadow: mode === "dark" ? `0 0 0 1px ${red}` : undefined,
    opacity: faded ? 0.75 : undefined,
  };
}

/** The striped box around a recovery step, folded or open. */
export function RecoveryBox({
  step,
  look,
  children,
}: {
  step: Step;
  look: RecoveryLook;
  children: ReactNode;
}) {
  const mode = useMode();
  return (
    <section
      className="p-3 outline-none focus-visible:ring-1 focus-visible:ring-ring"
      style={hazardStyle(mode, look === "hidden" || look === "not-needed")}
      data-step={step.id}
      data-kind="recovery"
      data-recovery={look}
      // The bar and the rail move the focus here (1.4.4).
      tabIndex={-1}
    >
      {children}
    </section>
  );
}

/** "RECOVERY" with its icon: the box's own heading. */
export function RecoveryHeading({ armed = false }: { armed?: boolean }) {
  const { t } = useTranslation();
  const mode = useMode();
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] font-bold tracking-wide uppercase"
      style={{ color: STRIPES[mode].red }}
      data-recovery-heading
    >
      <PluginIcon name="Siren" className="size-3.5 shrink-0" aria-hidden />
      {t(armed ? "recovery.headingArmed" : "recovery.heading")}
    </span>
  );
}

/**
 * What Arm does on its own (1.4.28, T-054): `run` runs the step (a command
 * or a sequence on a host that Run may start), `done` marks a step with no
 * command done. Any other step needs something from its body first (the
 * terminal, pasted output, a VM state, a choice, values, a secret): Arm
 * then shows its controls (null).
 */
export type RecoveryAction = "run" | "done" | null;

export function recoveryAction(
  step: Pick<
    Step,
    | "owner"
    | "hostId"
    | "command"
    | "sequence"
    | "runIn"
    | "where"
    | "decision"
    | "vm"
    | "settings"
    | "generate"
    | "ask"
  >,
): RecoveryAction {
  if (step.owner === "agent") return null;
  if (step.decision || step.vm || step.settings || step.generate || step.ask) {
    return null;
  }
  if (step.hostId !== null && (step.command !== null || step.sequence)) {
    return step.runIn === "terminal" ? null : "run";
  }
  if (step.command === null && !step.sequence && !step.where) return "done";
  return null;
}

/**
 * A recovery step that may not be used now: its heading, number and
 * title, and one line on why (its rule waits, or it is not needed).
 */
export function RecoveryFolded({
  step,
  look,
}: {
  step: Step;
  look: "hidden" | "not-needed";
}) {
  const { t } = useTranslation();
  const condition = step.condition;
  const line =
    look === "hidden"
      ? t("recovery.hidden", { rule: condition?.rule ?? "" })
      : t("recovery.notNeeded", { reason: condition?.reason ?? "" });
  return (
    <div className="flex flex-col gap-1" data-recovery-folded>
      <div className="flex flex-wrap items-center gap-2">
        <RecoveryHeading />
        <span className="font-mono text-xs text-muted-foreground" data-label>
          {stepLabel(step)}.
        </span>
        <h3 className="text-sm font-semibold text-muted-foreground">
          {step.title}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground" data-recovery-line>
        {line}
      </p>
    </div>
  );
}

/**
 * The top of a recovery step that may be used (1.4.28): never next, why
 * it can be used, its reason, and Arm right under the reason. Arm asks,
 * then runs the step or shows its controls; once armed, the warning and
 * Disarm.
 */
export function RecoveryBanner({
  step,
  armed,
  busy,
  canArm,
  onArm,
  onDisarm,
}: {
  step: Step;
  armed: boolean;
  busy: boolean;
  /** The runbook is open and the step may still start. */
  canArm: boolean;
  onArm: () => void;
  onDisarm: () => void;
}) {
  const { t } = useTranslation();
  const action = recoveryAction(step);
  return (
    <div
      className={cn(
        "flex flex-col items-start gap-1 border p-2 text-xs",
        armed
          ? "border-destructive bg-destructive/10"
          : "border-border bg-muted/20",
      )}
      data-recovery-banner={armed ? "armed" : "safe"}
      role={armed ? "alert" : undefined}
    >
      <p className="font-medium" data-recovery-line>
        {armed
          ? t("recovery.armedLine")
          : step.condition
            ? t("recovery.readyBecause", { reason: step.condition.reason })
            : t("recovery.readyAlways")}
      </p>
      {step.recovery && (
        <p data-recovery-reason>
          {t("recovery.reason", { reason: step.recovery.reason })}
        </p>
      )}
      {armed ? (
        <Button
          size="xs"
          variant="outline"
          className="mt-1"
          data-recovery-disarm
          disabled={busy}
          onClick={onDisarm}
        >
          {t("recovery.disarm")}
        </Button>
      ) : (
        canArm && (
          <Button
            size="xs"
            variant="destructive"
            className="mt-1"
            data-recovery-arm={action ?? "controls"}
            disabled={busy}
            onClick={onArm}
          >
            {t(
              action === "run"
                ? "recovery.armRun"
                : action === "done"
                  ? "recovery.armDone"
                  : "recovery.arm",
            )}
          </Button>
        )
      )}
    </div>
  );
}

/**
 * What the Arm question shows: the step, its reason, its rule, and what
 * its confirm does: the host and the exact command it runs (`run`), that
 * it marks the step done, or that its controls show.
 */
export function armDetails(
  t: (key: string, options?: Record<string, unknown>) => string,
  step: Step,
  runs: ReactNode,
): ReactNode {
  const action = recoveryAction(step);
  return (
    <div className="flex flex-col gap-2 text-sm" data-recovery-question>
      <p className="font-medium">
        {stepLabel(step)}. {step.title}
      </p>
      {step.recovery && (
        <p data-recovery-question-reason>
          {t("recovery.reason", { reason: step.recovery.reason })}
        </p>
      )}
      {step.condition && (
        <p className="text-muted-foreground">
          {t("recovery.because", { reason: step.condition.reason })}
        </p>
      )}
      {action === "run" && runs}
      <p>
        {t(
          action === "run"
            ? "recovery.armRunHint"
            : action === "done"
              ? "recovery.armDoneHint"
              : "recovery.armHint",
        )}
      </p>
    </div>
  );
}
