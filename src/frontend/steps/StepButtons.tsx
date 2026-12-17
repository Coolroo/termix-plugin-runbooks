/**
 * A step's buttons: Stop, Run, Send to terminal, Done or Failed for a step
 * with no command, Skip (with its reason) or Reopen, hide from agents and
 * Send to agent. The card works out what the step allows and passes it in.
 */

import { useState } from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { Button, Textarea, cn } from "@termix-ssh/plugin-sdk/ui";
import { isAgentStep } from "../../shared/steps";
import { resumeIndex } from "../../shared/sequence";
import { OutcomeButtons } from "../ui/ui";
import type { Run, Step } from "../api-types";
import type { VmStepState } from "../../shared/vms";
import type { CoreRead } from "../../shared/settings";
import type { PromptNote } from "../settings/core-settings";
import type { OutputSource } from "../../shared/api";

export interface StepActions {
  /** `waitLeftMs`: the step's wait timer still runs, this long. */
  run: (step: Step, waitLeftMs?: number) => void;
  /**
   * 1.4.10: runs a sequence again from the first item that did not pass
   * in its latest run (1-based `fromItem`).
   */
  continueFrom: (step: Step, fromItem: number, waitLeftMs?: number) => void;
  /** 1.4.10: ends the delay item that runs now. */
  skipDelay: (step: Step) => void;
  /** 1.4.10, phase 2: starts the next attempt of a waiting item now. */
  tryNow: (step: Step) => void;
  stop: (step: Step) => void;
  send: (step: Step, waitLeftMs?: number) => void;
  skip: (step: Step, reason: string) => void;
  reopen: (step: Step) => void;
  saveNote: (step: Step, note: string) => void;
  setHidden: (step: Step, hidden: boolean) => void;
  /** Records a step with no command as done or failed, with a note. */
  /**
   * Marks a step with no command done or failed; for a step run outside
   * Termix (1.4.0), with the output the person pasted.
   */
  manual: (
    step: Step,
    outcome: "done" | "failed",
    note: string,
    output?: string,
  ) => void;
  /** Confirm on a Decision step (1.4.6), with the chosen option ids. */
  decide: (step: Step, chosen: string[]) => void;
  /**
   * A VM step's button (1.4.7): asks, then HAW does the action; a console
   * opens in Remote Desktop. `state` is what the card read of the VM.
   */
  vm: (step: Step, state: VmStepState | null) => void;
  /**
   * 1.4.24: Arm on a recovery step: asks with its reason, then its buttons
   * show and a start sends confirmRecovery.
   */
  armRecovery: (step: Step) => void;
  /** 1.4.24: puts an armed recovery step back to safe. */
  disarmRecovery: (step: Step) => void;
  /** Done or Failed after a VM step's console (1.4.7). */
  vmEnd: (step: Step, outcome: "done" | "failed") => void;
  /**
   * A settings step's read of core (1.4.15), with the person's session:
   * the plugin, its fields and the values now. Rejects when the page
   * cannot reach core here.
   */
  settingsRead: (step: Step) => Promise<CoreRead>;
  /**
   * Apply on a settings step (1.4.15): asks, opens the run, writes the
   * values with the person's session, and ends the run with core's answer.
   */
  settingsApply: (step: Step, read: CoreRead) => void;
  /**
   * Apply through Termix's own prompt (1.4.23), for a read with viaPrompt:
   * checks the gates, asks core's prompt from the click, then records the
   * run with core's answer. Resolves what the card says when no run
   * records it (cancelled, press again, core's error), or null.
   */
  settingsPrompt: (step: Step, read: CoreRead) => Promise<PromptNote | null>;
  /** "I set them" on a settings step set by hand (1.4.15). */
  settingsByHand: (step: Step) => void;
  /** Done or Failed for a settings run whose Apply did not report back. */
  settingsEnd: (
    step: Step,
    run: Run,
    outcome: "done" | "failed",
    after: Record<string, unknown> | null,
  ) => void;
  /** Opens Termix's Plugins screen (1.4.15). */
  openPlugins: () => void;
  /** Asks for a note and sends the step to the runbook's agent (1.4.0). */
  sendToAgent: (step: Step) => void;
  /**
   * Make it (no value) or Save (the value a person pasted) on a secret
   * step (1.4.2). Resolves true when the server stored it.
   */
  secret: (step: Step, value?: string) => Promise<boolean>;
  /** `source`: pasted, or read from the terminal and maybe changed (1.4.10). */
  complete: (
    run: Run,
    pasted: string,
    outcome: "done" | "failed",
    exitCode: number | null,
    source: OutputSource,
  ) => void;
  /**
   * Types into a running command (1.4.6), then ends its input when `end`.
   * Resolves true when the server took it.
   */
  input: (
    run: Run,
    text: string,
    hidden: boolean,
    end: boolean,
  ) => Promise<boolean>;
}

export function StepButtons({
  step,
  runbookOpen,
  busy,
  actions,
  canSendToAgent,
  agentLabel,
  note,
  running,
  runnable,
  blocked,
  sendRefused,
  notYet,
  waitLeft,
  finish,
}: {
  step: Step;
  runbookOpen: boolean;
  busy: boolean;
  actions: StepActions;
  canSendToAgent: boolean;
  /** Who the runbook belongs to, for an agent step. */
  agentLabel: string;
  /** The note being typed: Done or Failed by hand keeps it. */
  note: string;
  /** A run of the step is running now. */
  running: boolean;
  /** Run and Send to terminal may run the command now. */
  runnable: boolean;
  /** Its standard input or its secrets are not there. */
  blocked: boolean;
  /** Why Send to terminal cannot give the command its input; null if it can. */
  sendRefused: string | null;
  /** The step's wait timer still runs. */
  notYet: boolean;
  waitLeft: number;
  /** The runbook's Finish step: Done closes the runbook (1.4.16). */
  finish: boolean;
}) {
  const { t } = useTranslation();
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState("");
  const agentStep = isAgentStep(step);
  const replaced = step.status === "replaced";
  // The author may allow only one of them (1.4.6): the other is not shown.
  const runIn = step.runIn ?? "either";
  // 1.4.10: a sequence runs with Run only, and may go on where it stopped.
  const sequence = Boolean(step.sequence);
  const latest = step.runs[0];
  const resume =
    sequence &&
    latest?.items &&
    latest.status === "failed" &&
    !running &&
    !replaced
      ? resumeIndex(latest.items)
      : null;
  const runInLine =
    runIn === "either"
      ? null
      : step.runInReason
        ? t(`runIn.${runIn}Why`, { reason: step.runInReason })
        : t(`runIn.${runIn}`);
  return (
    <>
      {(runbookOpen || canSendToAgent) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {runbookOpen && running && (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => actions.stop(step)}
            >
              {t("step.stop")}
            </Button>
          )}
          {runbookOpen && agentStep && step.status === "pending" && (
            <span
              className="self-center text-xs text-muted-foreground"
              data-agent-waiting
            >
              {t("step.agentWaiting", { label: agentLabel })}
            </span>
          )}
          {runbookOpen &&
            !agentStep &&
            !replaced &&
            step.hostId !== null &&
            (step.command !== null || sequence) && (
              <>
                {resume !== null && (
                  <Button
                    size="sm"
                    variant={notYet ? "outline" : "default"}
                    className={cn(notYet && "opacity-60")}
                    data-continue={resume + 1}
                    disabled={!runnable || busy || blocked}
                    onClick={() =>
                      actions.continueFrom(
                        step,
                        resume + 1,
                        notYet ? waitLeft : 0,
                      )
                    }
                  >
                    {t("step.continueFrom", { position: resume + 1 })}
                  </Button>
                )}
                {runIn !== "terminal" && (
                  <Button
                    size="sm"
                    variant={notYet || resume !== null ? "outline" : "default"}
                    className={cn(notYet && "opacity-60")}
                    data-not-yet={notYet || undefined}
                    disabled={!runnable || busy || blocked}
                    onClick={() => actions.run(step, notYet ? waitLeft : 0)}
                  >
                    {resume !== null ? t("step.runFromStart") : t("step.run")}
                  </Button>
                )}
                {runIn !== "run" && !sequence && (
                  <Button
                    size="sm"
                    variant={
                      runIn === "terminal" && !notYet ? "default" : "outline"
                    }
                    className={cn(notYet && "opacity-60")}
                    data-not-yet={notYet || undefined}
                    disabled={
                      !runnable || busy || blocked || Boolean(sendRefused)
                    }
                    title={sendRefused ?? undefined}
                    onClick={() => actions.send(step, notYet ? waitLeft : 0)}
                  >
                    {t("step.send")}
                  </Button>
                )}
              </>
            )}
          {runbookOpen &&
            !agentStep &&
            !step.secretStep &&
            !step.decision &&
            !step.vm &&
            !step.settings &&
            step.hostId === null &&
            step.command === null &&
            step.status === "pending" && (
              <OutcomeButtons
                attr="data-manual"
                disabled={busy}
                doneLabel={finish ? t("finish.done") : undefined}
                onOutcome={(outcome) => actions.manual(step, outcome, note)}
              />
            )}
          {runbookOpen &&
            (step.status === "pending" ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setSkipping(true)}
              >
                {t("step.skip")}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => actions.reopen(step)}
              >
                {t("step.reopen")}
              </Button>
            ))}
          {/* A decision has no output to hide (BUG-010). */}
          {runbookOpen && (!step.decision || step.hideOutputFromAgents) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                actions.setHidden(step, !step.hideOutputFromAgents)
              }
            >
              {step.hideOutputFromAgents
                ? t("step.showToAgents")
                : t("step.hideFromAgents")}
            </Button>
          )}
          {canSendToAgent && (
            <Button
              size="sm"
              variant="ghost"
              data-send-to-agent
              disabled={busy}
              onClick={() => actions.sendToAgent(step)}
            >
              {t("step.sendToAgent")}
            </Button>
          )}
        </div>
      )}

      {runbookOpen && runInLine && !replaced && step.status === "pending" && (
        <p className="mt-1 text-xs text-muted-foreground" data-run-in={runIn}>
          {runInLine}
        </p>
      )}

      {runbookOpen && sendRefused && step.status === "pending" && (
        <p className="mt-1 text-xs text-muted-foreground" data-send-refused>
          {sendRefused}
        </p>
      )}

      {skipping && (
        <div className="mt-2 flex flex-col gap-2">
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t("step.skipReason")}
            className="min-h-12 text-xs"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                actions.skip(step, reason);
                setSkipping(false);
                setReason("");
              }}
            >
              {t("step.skip")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSkipping(false)}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
