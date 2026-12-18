/**
 * What every person route shares, made once in registerPersonRoutes: the
 * guards, the claims on steps being run (held by the live runs) and the one
 * map of secret deletes to retry (removeRetryAt), and the checks before a
 * run. Two of these would share the live runs' claims, but nothing else
 * makes one.
 */

import { createPlatforms, type Platforms } from "../events/platforms.js";
import type { Request } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { InputError } from "../core/errors.js";
import { runbookResource, stepResource } from "../core/audit.js";
import { idParam, refuseApiKey, requireSignedIn } from "../core/http.js";
import type { RunbookRow, RunRow, StepRow } from "./store/types.js";
import { now, type Store } from "./store/store.js";
import {
  loadBundle,
  personView,
  typedSizes,
  withItems,
  type RunbookBundle,
} from "./view.js";
import {
  blockingProblem,
  conditionProblem,
  requireActionable,
  requireRevision,
  requireValues,
  runInProblem,
  staleProblem,
  waitProblem,
} from "./gates.js";
import { secretsPending } from "../secrets/secret-view.js";
import { NO_SECRETS, type Secrets } from "../secrets/secrets.js";
import { NO_HAW, type Haw } from "../vms/haw.js";
import { resolveStep, valuesObject } from "../values/effective.js";
import type { LiveRuns } from "../running/live.js";
import { stepStdin } from "../running/stdin.js";
import type { Events } from "../agents/events.js";
import { isSshHost } from "../../shared/hosts.js";
import { isOutsideStep, stepLabel } from "../../shared/steps.js";
import type { RepeatConflict, RunSummary } from "../../shared/api.js";
import { notNeededIds, type StepCondition } from "../conditions/conditions.js";
import { BAN_SLEEP_SETTING, filledSleep, itemFilledSleep } from "./no-sleep.js";
import { withWorkdir } from "../../shared/sequence.js";

const REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How long a failed delete of a closed runbook's secrets waits to retry. */
const REMOVE_RETRY_MS = 5 * 60 * 1000;
/** Why a step run outside Termix has no Run or Send (1.4.0). */
const OUTSIDE_STEP =
  "this step runs outside Termix: copy the command, run it there, then mark it Done or Failed with the output";

/** Why a VM step has no Run, Send or Mark done (1.4.7). */
export function vmStepProblem(): InputError {
  return new InputError(
    "this is a VM step: press its VM button, and HAW does the action",
    400,
    { code: "vm" },
  );
}

/** Why a settings step has no Run, Send or Done by hand (1.4.15). */
export function settingsStepProblem(): InputError {
  return new InputError(
    "this is a settings step: press Apply, and your browser writes the settings with your Termix session",
    400,
    { code: "settings" },
  );
}

/** The id in the path; a bad one is "not found" here. */
export const pathId = (req: Request) => idParam(req, "not found");

export type PersonKit = ReturnType<typeof createPersonKit>;

export function createPersonKit(
  ctx: PluginContext,
  store: Store,
  live: LiveRuns,
  secrets: Secrets,
  events: Events,
  notify: { enabled: () => Promise<boolean> },
  haw: Haw,
  /** Which hosts runs found to be Windows hosts (1.4.10, phase 3). */
  platforms: Platforms = createPlatforms(),
) {
  const actor = () => ctx.currentActor() as string;

  /** The runbook as the page shows it. */
  async function showRunbook(bundle: RunbookBundle) {
    const events = await store.listEvents({
      runbookId: bundle.runbook.id,
      limit: 1000,
      order: "newest",
    });
    const sent = events.filter((event) => event.type === "sent");
    // 1.4.17: the newest runbook-done event says who closed it and when.
    const closed =
      bundle.runbook.status === "open"
        ? null
        : (events.find((event) => event.type === "runbook-done") ?? null);
    // Secret steps (1.4.2) need the service connected, not only there.
    const secretSteps = bundle.steps.some((step) => step.generate || step.ask);
    const readiness = secretSteps ? await secrets.readiness() : null;
    // VM steps (1.4.7): whether HAW is there; the card asks it the rest.
    const vmSteps = bundle.steps.some((step) => step.vm);
    return personView(bundle, await hostNamer(), {
      secretsAvailable: await secrets.available(),
      noSecrets: NO_SECRETS,
      notifyEnabled: await notify.enabled(),
      sent,
      closed,
      ...(readiness
        ? {
            secretsReady: readiness.ready,
            secretsReason: readiness.reason,
            appSecrets: await secrets.appSecrets(),
          }
        : {}),
      userId: actor(),
      ...(vmSteps
        ? { vmsAvailable: await haw.available(), noVms: NO_HAW }
        : {}),
    });
  }

  /** A signed-in person: an acting user is set (core does this after login). */
  const signedIn = requireSignedIn(ctx, "sign in to Termix to use Runbooks");
  /** Not a core API key: approving a command takes a person in the UI. */
  const notApiKey = refuseApiKey(
    "a Termix API key cannot run, approve or change steps; use the Runbooks tab",
  );
  const use = [signedIn, ctx.rbac.require("use") as never];
  const act = [...use, notApiKey];
  const tokensRole = [
    signedIn,
    ctx.rbac.require("manage-tokens") as never,
    notApiKey,
  ];

  /**
   * Claims a step a run or a send is working on, and returns the function
   * that lets it go. Claimed before the step and its runs are read, so a
   * second click waits for nothing and cannot pass the repeat guard while
   * the first run is still being written. A Run keeps its claim until the
   * command ends, after the route has answered. The claims live with the
   * live runs, which tell a lost run by them (BUG-031).
   */
  function claim(stepId: number): () => void {
    if (!live.hold(stepId)) {
      throw new InputError("this step is already running", 409, {
        code: "running",
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      live.letGo(stepId);
    };
  }

  async function claimed<T>(
    stepId: number,
    fn: (stepId: number) => Promise<T>,
  ): Promise<T> {
    const release = claim(stepId);
    try {
      return await fn(stepId);
    } finally {
      release();
    }
  }

  /** One run as the person view shows it, live output included. */
  async function shownRun(runId: number) {
    const run = await store.getRun(runId);
    if (!run) return null;
    // A sequence's run shows its items, with their attempts (1.4.10).
    const [withList] = withItems(
      [run],
      await store.listRunItems({ runId }),
      await store.listRunAttempts({ runId }),
    );
    return typedSizes(live.show([withList])[0], actor());
  }

  async function hostNamer() {
    const names = new Map<number, string>();
    for (const host of await ctx.hosts.list()) {
      names.set(host.id, host.name || host.ip);
    }
    return (hostId: number) => names.get(hostId) ?? null;
  }

  /**
   * The host as the acting person may connect to it, refused unless it takes
   * SSH. Runbooks runs and types commands over SSH only, so a remote desktop
   * host (RDP, VNC, a console) is never a step's host.
   */
  async function sshHostFor(hostId: number, refused: string, why = "") {
    const host = await ctx.ssh.resolveHost(hostId);
    if (!host) throw new InputError(refused, 403);
    if (!isSshHost(host)) {
      throw new InputError(`host ${hostId} is not an SSH host${why}`, 400, {
        code: "not-ssh",
      });
    }
    return host;
  }

  async function bundleFor(runbookId: number): Promise<RunbookBundle> {
    const bundle = await loadBundle(store, runbookId, live);
    if (!bundle) throw new InputError("runbook not found", 404);
    return bundle;
  }

  async function stepContext(stepId: number) {
    const step = await store.getStep(stepId);
    if (!step) throw new InputError("step not found", 404);
    const bundle = await bundleFor(step.runbookId);
    return { step: bundle.steps.find((s) => s.id === step.id)!, bundle };
  }

  function runSummary(run: RunRow, sameStep: boolean): RunSummary {
    return {
      runId: run.id,
      stepId: run.stepId,
      runbookId: run.runbookId,
      sameStep,
      mode: run.mode,
      status: run.status,
      userId: run.userId,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      exitCode: run.exitCode,
    };
  }

  /**
   * The checks every run and every send to a terminal goes through: the
   * person saw this revision and this exact command, earlier steps are done,
   * and a repeat was confirmed.
   */
  async function checkRunnable(
    step: StepRow,
    bundle: RunbookBundle,
    input: Record<string, unknown>,
    options: { agentChecked?: boolean; via: "run" | "terminal" },
  ) {
    requireActionable(step, bundle, { agentOk: options.agentChecked });
    if (isOutsideStep(step)) {
      throw new InputError(OUTSIDE_STEP, 409, { code: "outside" });
    }
    if (step.vm) throw vmStepProblem();
    if (step.settings) throw settingsStepProblem();
    if (step.hostId === null || (step.command === null && !step.sequence)) {
      throw new InputError("this step has no command to run", 400);
    }
    // 1.4.10: a terminal runs one command; a sequence has delays and more.
    if (step.sequence && options.via === "terminal") {
      throw new InputError(
        "this step is a sequence of items: use Run; Send to terminal runs one command",
        409,
        { code: "sequence" },
      );
    }
    // The author said how it starts (1.4.6): before the questions a person
    // could answer, since no answer changes it.
    const refused = runInProblem(step, options.via);
    if (refused) throw refused;
    const stdin = stepStdin(step, bundle.steps);
    const resolved = resolveStep(step, valuesObject(bundle.values), stdin);
    requireRevision(step, input);
    requireValues(resolved.missing);
    if (input.commandHash !== resolved.hash) throw staleProblem();
    // A value that makes the command wait a fixed time (BUG-022 L6): the
    // ban reads commands when written, and values only once filled in.
    if ((await ctx.settings.get<boolean>(BAN_SLEEP_SETTING)) !== false) {
      const sleep = resolved.items
        ? step.sequence!.reduce<string | null>(
            (found, item, index) =>
              found ?? itemFilledSleep(item, resolved.items![index]),
            null,
          )
        : filledSleep(
            withWorkdir(step.command!, step.workdir),
            resolved.command!,
          );
      if (sleep) throw new InputError(sleep, 400, { code: "sleep" });
    }
    // Before the questions about order and repeats: no answer to them makes
    // a remote desktop host run a shell command.
    const host = await sshHostFor(
      step.hostId,
      "you cannot connect to this host",
      "; Runbooks runs commands over SSH only",
    );
    // A step its rule says is not needed (1.4.6), unless "Run anyway".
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
    // The author asked to wait after the previous step ended.
    const wait = waitProblem(step, bundle, input.waitAnyway === true);
    if (wait.problem) throw wait.problem;
    if (input.confirmRepeat !== true) {
      const sameStep = bundle.runsByStep.get(step.id)?.[0];
      const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString();
      const recent =
        sameStep ?? (await store.lastRunOfHash(resolved.runHash!, since));
      if (recent) {
        throw new InputError(
          sameStep
            ? "this step already ran"
            : "the same command ran on this host in the last 24 hours",
          409,
          {
            code: "repeat",
            repeat: runSummary(recent, Boolean(sameStep)),
          } satisfies RepeatConflict,
        );
      }
    }
    const access = await ctx.hosts.checkAccess(step.hostId, "connect");
    if (!access.hasAccess) {
      throw new InputError("you cannot connect to this host", 403);
    }
    // A secret this step captures has nowhere to go without the service.
    if (step.secretCaptures.length > 0) await secrets.require();
    return {
      hostId: step.hostId,
      host,
      command: resolved.command!,
      /** The run's identity, kept with it (not the approved hash). */
      hash: resolved.runHash!,
      /** The checks with their values filled in (BUG-007). */
      checks: resolved.checks,
      /** 1.4.10: a sequence's items as approved; null for one command. */
      items: resolved.items,
      stdin,
      /** Seconds of the wait the person chose to skip, if any. */
      skippedWait: wait.skippedSeconds,
      /** The rule the person chose to pass over (1.4.6), if any. */
      overridden: condition.overridden,
    };
  }

  /** Audits a start of a step its when rule says is not needed (1.4.6). */
  async function auditNotNeeded(
    req: Request,
    step: StepRow,
    overridden: StepCondition | null,
  ) {
    if (!overridden) return;
    await audit(
      req,
      "runbooks_step_not_needed_started",
      step,
      `runbook ${step.runbookId} step ${stepLabel(step)} started although it is not needed (${overridden.reason})`,
      true,
    );
  }

  /** Audits a start before the runbook's wait was over. */
  async function auditSkippedWait(
    req: Request,
    step: StepRow,
    seconds: number | null,
  ) {
    if (seconds === null) return;
    await audit(
      req,
      "runbooks_step_wait_skipped",
      step,
      `runbook ${step.runbookId} step ${stepLabel(step)} started ${seconds} s before its wait was over`,
      true,
    );
  }

  /** When to try again to delete a closed runbook's secrets. */
  const removeRetryAt = new Map<number, number>();

  /**
   * Deletes the secrets a done or abandoned runbook captured, as the person
   * of this request (who needs Use secrets). Tried again on later reads
   * when it fails, at most every 5 minutes; OpenBao Secrets deletes what is
   * left when it expires. Returns whether it deleted them.
   */
  async function removeSecrets(
    req: Request,
    runbook: RunbookRow,
    steps: StepRow[],
    force = false,
  ): Promise<boolean> {
    if (runbook.status === "open" || !secretsPending(runbook, steps)) {
      return false;
    }
    if (!(await secrets.available())) return false;
    if (!force && (removeRetryAt.get(runbook.id) ?? 0) > Date.now()) {
      return false;
    }
    const line = {
      action: "runbooks_secrets_remove",
      ...runbookResource(runbook),
      request: req,
    };
    try {
      const count = await secrets.removeRunbook(runbook.id);
      await store.touchRunbook(runbook.id, { secretsRemovedAt: now() });
      await store.persist();
      removeRetryAt.delete(runbook.id);
      await ctx.audit.record({
        ...line,
        details: `runbook ${runbook.id} is ${runbook.status}: deleted ${count} captured secrets`,
        success: true,
      });
      return true;
    } catch (error) {
      removeRetryAt.set(runbook.id, Date.now() + REMOVE_RETRY_MS);
      await ctx.audit.record({
        ...line,
        details: `runbook ${runbook.id} is ${runbook.status}: could not delete its captured secrets`,
        success: false,
        errorMessage: error instanceof Error ? error.message : "failed",
      });
      return false;
    }
  }

  /**
   * Sets a runbook's status as the person's Mark done, Abandon or Reopen:
   * one change with its runbook-done event, then, once it is closed, the
   * secrets it captured are deleted. The status route and Done on a
   * Finish step (1.4.16) both end a runbook here.
   */
  async function setRunbookStatus(
    req: Request,
    before: RunbookRow,
    status: RunbookRow["status"],
  ): Promise<void> {
    await events.changeRunbook(before.id, before.status, { status }, actor());
    const closed = await bundleFor(before.id);
    // Done or abandoned: the secrets it captured are deleted now.
    await removeSecrets(req, closed.runbook, closed.steps, true);
  }

  /** ", stored secret a, b" for an audit line: names only. */
  const storedNote = (names: string[]) =>
    names.length ? `, stored secret ${names.join(", ")}` : "";

  async function audit(
    req: Request,
    action: string,
    step: StepRow,
    details: string,
    success: boolean,
    errorMessage?: string,
  ) {
    await ctx.audit.record({
      action,
      ...stepResource(step),
      details,
      success,
      errorMessage,
      request: req,
    });
  }

  return {
    ctx,
    store,
    live,
    secrets,
    events,
    notify,
    haw,
    platforms,
    actor,
    use,
    act,
    tokensRole,
    claim,
    claimed,
    showRunbook,
    shownRun,
    sshHostFor,
    bundleFor,
    stepContext,
    runSummary,
    checkRunnable,
    auditSkippedWait,
    auditNotNeeded,
    removeSecrets,
    setRunbookStatus,
    storedNote,
    audit,
  };
}
