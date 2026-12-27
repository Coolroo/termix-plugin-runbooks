/**
 * What every step button does (StepActions): the confirms and questions
 * before a run, then the request. Built on the runbook's one kit
 * (useRunbook), so every action shares its busy flag and its errors.
 */

import { useRef, type ReactNode, type RefObject } from "react";
import {
  usePluginApi,
  useTranslation,
  type TermixApp,
  type useShell,
} from "@termix-ssh/plugin-sdk/frontend";
import { useConfirm } from "@termix-ssh/plugin-sdk/ui";
import { toast } from "sonner";
import { isOutsideStep, stepLabel } from "../../shared/steps";
import { isFinishStep } from "../../shared/step-kinds";
import type { StepActions } from "../steps/StepButtons";
import { blockingText, earlyTitle } from "../ui/format";
import { useTerminalSend } from "../running/use-terminal-send";
import { endCapture } from "../running/terminal-capture";
import { useSecretAttempt } from "../secrets/use-secret-attempt";
import {
  commandDetails,
  continueDetails,
  repeatDetails,
  runDetails,
  usePromptRequest,
  type FinishAnswer,
} from "./prompts";
import type { AskedConflict, Flags, RunbookKit } from "./use-runbook";
import type {
  Run,
  Runbook,
  SettingsChecked,
  SettingsOpened,
  Step,
  VmPressed,
} from "../api-types";
import { vmButtonKey } from "../vms/VmStepBody";
import { armDetails, recoveryAction } from "../steps/RecoveryFrame";
import { consoleOpener, vmDetails } from "../vms/vm-prompts";
import {
  coreSettings,
  NOT_ALLOWED_NOW,
  promptTakesListEdits,
  settingsPrompt,
  type CoreWrite,
  type PromptNote,
  type SettingsChangeResult,
} from "../settings/core-settings";
import { settingsDetails } from "../settings/settings-prompts";
import {
  hiddenKeysOf,
  isListEdit,
  maskKeys,
  mergedValues,
  pickKeys,
  promptRequest,
  SETTINGS_CHANGED_EVENT,
  settingsRefusal,
  type CoreRead,
  type JsonValue,
} from "../../shared/settings";

/** Core's Plugins screen: a singleton tab of the shell. */
const PLUGINS_TAB = "plugins";

export function useStepActions(
  app: TermixApp,
  kit: RunbookKit,
  /** The shell, kept in a ref: a send outlives the render that started it. */
  shellRef: RefObject<ReturnType<typeof useShell>>,
) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const confirm = useConfirm();
  const {
    runbook,
    setRunbook,
    watched,
    load,
    withBusy,
    postAndShow,
    postRunbook,
    postThenLoad,
    sendAsking,
  } = kit;

  /** The open early-start question, if any. */
  const [early, askEarlyPrompt] = usePromptRequest<
    { title: string; details: ReactNode },
    boolean
  >();
  /** The open Send to agent dialog, if any. */
  const [sending, askSend] = usePromptRequest<
    { step: Step; label: string },
    string | null
  >();
  /** The open question before Done on a Finish step (1.4.16), if any. */
  const [finishing, askFinish] = usePromptRequest<
    { open: Step[]; canTick: boolean },
    FinishAnswer
  >();

  /**
   * The steps Done on a Finish step or the built-in Finish card asks about
   * (1.4.16): pending and needed, but `except`. A recovery step is not
   * one (1.4.24): it stands aside until someone needs it.
   */
  const openSteps = (except: number | null) =>
    (runbook?.steps ?? []).filter(
      (each) =>
        each.id !== except &&
        each.status === "pending" &&
        !each.condition?.notNeeded &&
        !each.recovery,
    );

  /**
   * Done on the runbook's Finish step closes the runbook (1.4.16). While
   * other steps are open (pending, and needed), the person chooses first:
   * close it, or only tick the step. Resolves the flags for the request,
   * or null for Cancel.
   */
  const finishFlags = async (
    step: Step,
    outcome: "done" | "failed",
  ): Promise<Flags | null> => {
    const steps = runbook?.steps ?? [];
    const index = steps.findIndex((each) => each.id === step.id);
    if (outcome !== "done" || !isFinishStep(steps, index)) return {};
    const open = openSteps(step.id);
    if (open.length === 0) return {};
    const answer = await askFinish({ open, canTick: true });
    if (answer === null) return null;
    return answer === "tick" ? { keepOpen: true } : {};
  };

  /**
   * Done on the built-in Finish card (1.4.17) marks the runbook done, as
   * Mark done does. While steps are open it asks first, as Done on a
   * Finish step does, without Only tick this step: the card is no step.
   */
  const finishRunbook = () =>
    void withBusy(async () => {
      if (!runbook) return;
      const open = openSteps(null);
      if (open.length > 0) {
        const answer = await askFinish({ open, canTick: false });
        if (answer !== "close") return;
      }
      await postAndShow(`/runbooks/${runbook.id}/status`, { status: "done" });
    });

  /**
   * Asks before a start while the step's wait timer runs: one question,
   * Cancel first. Resolves true for Start anyway.
   */
  const askEarly = (
    step: Step,
    leftMs: number,
    withDetails: boolean,
    reason: string = step.wait?.reason ?? "",
  ) =>
    askEarlyPrompt({
      title: earlyTitle(t, leftMs, reason),
      details: withDetails ? runDetails(t, step) : commandDetails(t, step),
    });

  /**
   * Asks before starting a step its rule says is not needed (1.4.6, D3):
   * Cancel first. Resolves true for Run anyway.
   */
  const askNotNeeded = (conflict: { rule: string; reason: string }) =>
    confirm({
      title: t("notNeeded.title"),
      description: t("notNeeded.hint", { ...conflict }),
      confirmLabel: t("notNeeded.anyway"),
      destructive: false,
    });

  /** Posts a run or a send, asking about a repeat, a wait or the order. */
  const attempt = (
    mode: "run" | "terminal" | "continue",
    step: Step,
    flags: Flags = {},
    /** 1.4.10: Continue names the item it goes on from. */
    extra: Record<string, unknown> = {},
  ): Promise<Run | null> =>
    sendAsking(
      async (more) =>
        (
          await api.post<Run>(`/steps/${step.id}/${mode}`, {
            revision: step.revision,
            commandHash: step.commandHash,
            ...extra,
            ...more,
          })
        ).data,
      {
        question: (conflict) => {
          switch (conflict.code) {
            case "repeat": {
              // A Run's repeat always names the run before.
              const repeat = conflict.repeat;
              if (!repeat) return null;
              return confirm({
                title: t(
                  repeat.sameStep ? "repeat.titleStep" : "repeat.titleHash",
                ),
                description: repeatDetails(t, repeat, step),
                confirmLabel: t("repeat.again"),
                destructive: false,
              });
            }
            case "wait":
              return askEarly(
                step,
                conflict.remainingSeconds * 1000,
                mode !== "terminal",
                conflict.reason ?? "",
              );
            case "order":
              return confirm({
                title: t("order.title"),
                description: t("order.hint", {
                  steps: blockingText(conflict.blocking),
                }),
                confirmLabel: t("order.anyway"),
                destructive: false,
              });
            case "not-needed":
              return askNotNeeded(conflict);
            case "force":
              // Only a VM step asks about force (1.4.7).
              return null;
          }
        },
      },
      flags,
    );

  /** Asks about a repeat, a wait, the order or a rule before a start. */
  const startQuestion =
    (step: Step, repeatTitle: string) => (conflict: AskedConflict) => {
      switch (conflict.code) {
        case "repeat": {
          const repeat = conflict.repeat;
          if (!repeat) return null;
          return confirm({
            title: t(repeat.sameStep ? "repeat.titleStep" : repeatTitle),
            description: repeatDetails(t, repeat, step),
            confirmLabel: t("repeat.again"),
            destructive: false,
          });
        }
        case "wait":
          return askEarly(
            step,
            conflict.remainingSeconds * 1000,
            false,
            conflict.reason ?? "",
          );
        case "order":
          return confirm({
            title: t("order.title"),
            description: t("order.hint", {
              steps: blockingText(conflict.blocking),
            }),
            confirmLabel: t("order.anyway"),
            destructive: false,
          });
        case "not-needed":
          return askNotNeeded(conflict);
        default:
          return null;
      }
    };

  /**
   * Opens a settings step's run (1.4.15) for the request the card showed,
   * asking what the server asks. Resolves the run, or null.
   */
  const openSettings = async (
    step: Step,
    extra: Record<string, unknown>,
    flags: Flags = {},
  ) =>
    (
      await sendAsking(
        async (more) =>
          (
            await api.post<SettingsOpened>(`/steps/${step.id}/settings`, {
              revision: step.revision,
              settingsHash: step.settingsHash,
              ...extra,
              ...more,
            })
          ).data,
        { question: startQuestion(step, "settingsStep.repeatTitle") },
        flags,
      )
    )?.run ?? null;

  /**
   * Checks a settings step's gates (1.4.23) without opening a run, asking
   * what the server asks. Resolves the flags the person said yes to, or
   * null.
   */
  const checkSettings = async (step: Step, flags: Flags) => {
    let used = flags;
    const checked = await sendAsking(
      async (more) => {
        used = more;
        return (
          await api.post<SettingsChecked>(`/steps/${step.id}/settings`, {
            revision: step.revision,
            settingsHash: step.settingsHash,
            check: true,
            ...more,
          })
        ).data;
      },
      { question: startQuestion(step, "settingsStep.repeatTitle") },
      flags,
    );
    return checked ? used : null;
  };

  /**
   * The gate answers of a settings step whose Apply core did not take
   * ("Not allowed now"): the next Apply does not ask them again.
   */
  const promptFlags = useRef(new Map<number, Flags>());

  const core = coreSettings(
    app.fetch,
    settingsPrompt(app),
    promptTakesListEdits(app),
  );

  const secretAttempt = useSecretAttempt(kit);
  const openConsole = consoleOpener(app, t);
  const send = useTerminalSend(app, shellRef, kit, attempt, askEarly);

  const actions: StepActions = {
    secret: (step, value) => withBusy(() => secretAttempt(step, value)),

    run: (step, waitLeftMs = 0) =>
      void withBusy(async () => {
        // Early on a wait timer: one question, and it is about the wait.
        let flags: Flags = {};
        if (waitLeftMs > 0) {
          if (!(await askEarly(step, waitLeftMs, true))) return;
          flags = { waitAnyway: true };
        } else {
          const ok = await confirm({
            title: t("run.confirmTitle", { position: stepLabel(step) }),
            description: runDetails(t, step),
            confirmLabel: t("run.confirm"),
            destructive: false,
          });
          if (!ok) return;
        }
        const run = await attempt("run", step, flags);
        if (run) {
          if (run.running || run.status === "running") {
            watched.current.add(run.id);
          } else if (run.status === "done") toast.success(t("run.ok"));
          else toast.error(t("run.notOk"));
        }
        await load();
      }),

    continueFrom: (step, fromItem, waitLeftMs = 0) =>
      void withBusy(async () => {
        let flags: Flags = {};
        if (waitLeftMs > 0) {
          if (!(await askEarly(step, waitLeftMs, true))) return;
          flags = { waitAnyway: true };
        } else {
          const ok = await confirm({
            title: t("continue.title", {
              position: stepLabel(step),
              item: fromItem,
            }),
            description: continueDetails(t, step, fromItem),
            confirmLabel: t("continue.confirm"),
            destructive: false,
          });
          if (!ok) return;
        }
        const run = await attempt("continue", step, flags, { fromItem });
        if (run && (run.running || run.status === "running")) {
          watched.current.add(run.id);
        }
        await load();
      }),

    // No question: a delay waits for nothing on the host.
    skipDelay: (step) =>
      void withBusy(() => postThenLoad(`/steps/${step.id}/skip-delay`)),

    // No question either: the attempt was approved with the Run.
    tryNow: (step) =>
      void withBusy(() => postThenLoad(`/steps/${step.id}/try-now`)),

    stop: (step) =>
      void withBusy(async () => {
        const ok = await confirm({
          title: t("stop.title", { position: stepLabel(step) }),
          description: t("stop.hint"),
          confirmLabel: t("stop.confirm"),
          destructive: true,
        });
        if (!ok) return;
        await postThenLoad(`/steps/${step.id}/stop`);
      }),

    send,

    // 1.4.24: Arm asks with the step's reason. 1.4.28 (T-054): its confirm
    // runs a step with one action (Run, or Done for a step with no
    // command) with confirmRecovery, in place of Run's own confirm; any
    // other step is armed and shows its controls, whose starts send
    // confirmRecovery (use-runbook's sendAsking).
    armRecovery: (step) =>
      void withBusy(async () => {
        const action = recoveryAction(step);
        const ok = await confirm({
          title: t("recovery.armTitle", { label: stepLabel(step) }),
          description: armDetails(t, step, runDetails(t, step)),
          confirmLabel: t(
            action === "run"
              ? "recovery.armRunConfirm"
              : action === "done"
                ? "recovery.armDoneConfirm"
                : "recovery.armConfirm",
          ),
          destructive: true,
        });
        if (!ok) return;
        const armed = { confirmRecovery: true };
        if (action === "run") {
          const run = await attempt("run", step, armed);
          if (run) {
            if (run.running || run.status === "running") {
              watched.current.add(run.id);
            } else if (run.status === "done") toast.success(t("run.ok"));
            else toast.error(t("run.notOk"));
          }
          await load();
        } else if (action === "done") {
          const data = await sendAsking(
            async (flags) =>
              (
                await api.post<Runbook>(`/steps/${step.id}/manual`, {
                  outcome: "done",
                  note: step.ownerNote,
                  ...armed,
                  ...flags,
                })
              ).data,
            {
              question: (conflict) =>
                conflict.code === "not-needed" ? askNotNeeded(conflict) : null,
            },
          );
          if (data) setRunbook(data);
        } else {
          kit.setArmedStep(step.id, true);
        }
      }),

    disarmRecovery: (step) => kit.setArmedStep(step.id, false),

    skip: (step, reason) => postRunbook(`/steps/${step.id}/skip`, { reason }),

    manual: (step, outcome, note, output) =>
      void withBusy(async () => {
        const finish = await finishFlags(step, outcome);
        if (finish === null) return;
        // A step that is not needed asks "Run anyway?" first (1.4.6).
        const data = await sendAsking(
          async (flags) =>
            (
              await api.post<Runbook>(`/steps/${step.id}/manual`, {
                outcome,
                note,
                // A step run outside Termix: bound to the revision shown.
                ...(isOutsideStep(step)
                  ? { output: output ?? "", revision: step.revision }
                  : {}),
                ...finish,
                ...flags,
              })
            ).data,
          {
            question: (conflict) =>
              conflict.code === "not-needed" ? askNotNeeded(conflict) : null,
          },
        );
        if (data) setRunbook(data);
      }),

    reopen: (step) => {
      // D8 (1.4.6): a new choice leaves the steps that ran on the old one.
      if (step.decisionRan.length === 0) {
        postRunbook(`/steps/${step.id}/reopen`);
        return;
      }
      void withBusy(async () => {
        const ok = await confirm({
          title: t("decision.reopenTitle"),
          description: t("decision.reopenHint", {
            steps: blockingText(step.decisionRan),
          }),
          confirmLabel: t("decision.reopen"),
          destructive: false,
        });
        if (ok) await postAndShow(`/steps/${step.id}/reopen`);
      });
    },

    decide: (step, chosen) =>
      void withBusy(async () => {
        const data = await sendAsking(
          async (flags) =>
            (
              await api.post<Runbook>(`/steps/${step.id}/decide`, {
                revision: step.revision,
                chosen,
                ...flags,
              })
            ).data,
          {
            question: (conflict) => {
              switch (conflict.code) {
                case "not-needed":
                  return askNotNeeded(conflict);
                case "order":
                  return confirm({
                    title: t("order.title"),
                    description: t("order.hint", {
                      steps: blockingText(conflict.blocking),
                    }),
                    confirmLabel: t("order.anyway"),
                    destructive: false,
                  });
                default:
                  return null;
              }
            },
          },
        );
        if (data) setRunbook(data);
      }),

    vm: (step, state) =>
      void withBusy(async () => {
        const spec = step.vm!;
        const button = t(vmButtonKey(spec));
        const ok = await confirm({
          title: t("vm.confirmTitle", { button, name: spec.name }),
          description: vmDetails(t, step, state),
          confirmLabel: button,
          destructive: spec.force,
        });
        if (!ok) return;
        const data = await sendAsking(
          async (flags) =>
            (
              await api.post<VmPressed>(`/steps/${step.id}/vm`, {
                revision: step.revision,
                ...flags,
              })
            ).data,
          {
            question: (conflict) => {
              switch (conflict.code) {
                case "force":
                  // H5: its own question, in red, after the first one.
                  return confirm({
                    title: t(`vm.forceTitle.${conflict.action}`, {
                      name: conflict.name,
                    }),
                    description: t("vm.forceHint"),
                    confirmLabel: button,
                    destructive: true,
                  });
                case "repeat": {
                  const repeat = conflict.repeat;
                  if (!repeat) return null;
                  return confirm({
                    title: t(
                      repeat.sameStep ? "repeat.titleStep" : "vm.repeatTitle",
                    ),
                    description: repeatDetails(t, repeat, step),
                    confirmLabel: t("repeat.again"),
                    destructive: false,
                  });
                }
                case "wait":
                  return askEarly(
                    step,
                    conflict.remainingSeconds * 1000,
                    false,
                    conflict.reason ?? "",
                  );
                case "order":
                  return confirm({
                    title: t("order.title"),
                    description: t("order.hint", {
                      steps: blockingText(conflict.blocking),
                    }),
                    confirmLabel: t("order.anyway"),
                    destructive: false,
                  });
                case "not-needed":
                  return askNotNeeded(conflict);
              }
            },
          },
        );
        if (!data) {
          await load();
          return;
        }
        if (data.run.running || data.run.status === "running") {
          watched.current.add(data.run.id);
        }
        if (data.consoleHost) await openConsole(data.consoleHost, spec.name);
        await load();
      }),

    vmEnd: (step, outcome) =>
      postRunbook(`/steps/${step.id}/vm/end`, { outcome }),

    settingsRead: (step) =>
      core.read(step.settings!.plugin, step.settings!.scope),

    settingsApply: (step, shown: CoreRead) =>
      void withBusy(async () => {
        const spec = step.settings!;
        const asked = step.resolvedSettings!;
        const keys = Object.keys(asked);
        // Secret or custom fields: their values are never sent to Runbooks.
        const hiddenKeys = hiddenKeysOf(asked, shown);
        const ok = await confirm({
          title: t("settingsStep.confirmTitle", {
            name: shown.plugin?.name ?? spec.plugin,
          }),
          description: settingsDetails(t, step, shown),
          confirmLabel: t("settingsStep.apply"),
          destructive: false,
        });
        if (!ok) return;
        // A list edit (1.4.29) merges into the list as it is at the click:
        // read again, as someone may have changed it since the card read.
        let read = shown;
        let values: Record<string, JsonValue> | null = asked;
        if (Object.values(asked).some(isListEdit)) {
          try {
            read = await core.read(spec.plugin, spec.scope);
          } catch {
            toast.error(t("settingsStep.notApplied"));
            return;
          }
          values = settingsRefusal(asked, read)
            ? null
            : mergedValues(asked, read);
          if (!values) {
            toast.error(t("settingsStep.notApplied"));
            await load();
            return;
          }
        }
        const run = await openSettings(step, {
          before: maskKeys(pickKeys(read.values, keys), hiddenKeys),
          ...(hiddenKeys.length ? { hiddenKeys } : {}),
        });
        if (!run) {
          await load();
          return;
        }
        // The write, with the person's own session, at the click.
        let answer: CoreWrite | null = null;
        try {
          answer = await core.write(spec.plugin, spec.scope, values);
        } catch {
          answer = null;
        }
        const done = answer?.status === 200;
        if (done) {
          // As core's own screen does: open settings views and the
          // plugin's onSettingsChanged read again.
          window.dispatchEvent(
            new CustomEvent(SETTINGS_CHANGED_EVENT, {
              detail: { pluginId: spec.plugin, scope: spec.scope },
            }),
          );
        }
        await postAndShow(`/steps/${step.id}/settings/end`, {
          runId: run.id,
          outcome: done ? "done" : "failed",
          status: answer?.status ?? null,
          after: done
            ? maskKeys(pickKeys(answer!.values, keys), hiddenKeys)
            : null,
          errors: answer?.errors ?? null,
          error: !answer
            ? t("settingsStep.noAnswer")
            : done
              ? null
              : answer.status === 403
                ? t("settingsStep.role")
                : `HTTP ${answer.status}${answer.error ? `: ${answer.error}` : ""}`,
        });
        if (done) toast.success(t("settingsStep.applied"));
        else toast.error(t("settingsStep.notApplied"));
      }),

    settingsPrompt: (step, read: CoreRead) =>
      withBusy(async (): Promise<PromptNote | null> => {
        const spec = step.settings!;
        const values = step.resolvedSettings!;
        const keys = Object.keys(values);
        const hiddenKeys = hiddenKeysOf(values, read);
        // A list edit goes to core as `edits` (1.4.29): core merges it.
        // The gates first, so a no there never reaches core's prompt.
        const flags = await checkSettings(
          step,
          promptFlags.current.get(step.id) ?? {},
        );
        if (!flags) return null;
        // Core's prompt is the confirm: it shows each value now and the
        // new one, and saves them with the person's session.
        let result: SettingsChangeResult;
        try {
          result = await core.request({
            plugin: spec.plugin,
            scope: spec.scope,
            ...promptRequest(values),
            reason: t("settingsStep.prompt.reason", {
              runbook: runbook?.title ?? "",
              step: stepLabel(step),
              title: step.title,
            }),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (message === NOT_ALLOWED_NOW) {
            // Core takes a request only within seconds of a click here; a
            // question above can take longer. Apply again skips them.
            promptFlags.current.set(step.id, flags);
            return { kind: "again" };
          }
          return { kind: "error", message: message || t("error.generic") };
        }
        promptFlags.current.delete(step.id);
        if (result.cancelled) return { kind: "cancelled" };
        // The run records what core answered: core's prompt read the
        // values before, which the page may not, so before stays empty.
        const run = await openSettings(
          step,
          hiddenKeys.length ? { hiddenKeys } : {},
          flags,
        );
        if (!run) {
          await load();
          return null;
        }
        const done = result.ok;
        await postAndShow(`/steps/${step.id}/settings/end`, {
          runId: run.id,
          outcome: done ? "done" : "failed",
          status: null,
          after: done
            ? maskKeys(pickKeys(result.values, keys), hiddenKeys)
            : null,
          errors: result.errors ?? null,
          error: done ? null : (result.error ?? null),
        });
        if (done) toast.success(t("settingsStep.applied"));
        else toast.error(t("settingsStep.notApplied"));
        return null;
      }),

    settingsByHand: (step) =>
      void withBusy(async () => {
        const ok = await confirm({
          title: t("settingsStep.byHand.confirmTitle"),
          description: t("settingsStep.byHand.confirmHint"),
          confirmLabel: t("settingsStep.byHand.done"),
          destructive: false,
        });
        if (!ok) return;
        await openSettings(step, { manual: true });
        await load();
      }),

    settingsEnd: (step, run, outcome, after) =>
      postRunbook(`/steps/${step.id}/settings/end`, {
        runId: run.id,
        outcome,
        after,
      }),

    openPlugins: () => app.tabs.openSingletonTab(PLUGINS_TAB),

    sendToAgent: (step) =>
      void withBusy(async () => {
        const label = runbook?.agentLabel ?? "";
        const note = await askSend({ step, label });
        if (note === null) return;
        await postAndShow(`/steps/${step.id}/send-to-agent`, { note }, () =>
          toast.success(t("sendAgent.sent", { label })),
        );
      }),

    // Not busy: the note saves while the person goes on.
    saveNote: (step, note) =>
      void postThenLoad(`/steps/${step.id}/note`, { ownerNote: note }),

    setHidden: (step, hidden) =>
      postRunbook(`/steps/${step.id}/hide`, { hidden }),

    complete: (run, pasted, outcome, exitCode, source) =>
      void withBusy(() =>
        postThenLoad<Run>(
          `/runs/${run.id}/complete`,
          {
            pastedOutput: pasted,
            outcome,
            outputSource: source,
            ...(exitCode !== null ? { exitCode } : {}),
          },
          (data) => {
            // The run has its output: the terminal is no longer read for it.
            endCapture(run.id);
            if (outcome === "done" && data?.status === "failed") {
              toast.error(t("checks.failedToast"));
            }
          },
        ),
      ),

    // Not behind the busy flag: Stop stays at hand while a prompt waits.
    input: async (run, text, hidden, end) => {
      let ok = false;
      await postThenLoad<Run>(
        `/runs/${run.id}/input`,
        { text, hidden, ...(end ? { end: true } : {}) },
        () => {
          ok = true;
        },
      );
      return ok;
    },
  };

  return { actions, early, sending, finishing, finishRunbook };
}
