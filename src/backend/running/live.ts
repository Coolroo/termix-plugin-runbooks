/**
 * Runs that are running now: their output so far, kept in memory while the
 * command runs and written to the run row at most every FLUSH_MS, so a
 * person (or an agent) can read it as it grows and a Termix restart keeps
 * what had arrived.
 */

import type { RunRow } from "../runbooks/store/types.js";
import { now, type Store } from "../runbooks/store/store.js";
import type { StreamName } from "./stream-exec.js";
import { SYSTEM, type Events, type FailReason } from "../agents/events.js";
import type { Run, RunInput } from "../../shared/api.js";
import { noErrorParts } from "./run-error.js";
import { ownWork } from "../core/acting.js";
import { joinedOutput } from "./output-limits.js";

const FLUSH_MS = 2000;
export const INTERRUPTED = "interrupted: Termix restarted while it ran";
export const PLUGIN_STOPPED = "interrupted: Runbooks was stopped while it ran";
/**
 * BUG-031: a run stored as running that nothing in this process runs any
 * more, so nothing will write its end.
 */
export const LOST =
  "interrupted: its command was no longer running, and its end was never written";
/**
 * BUG-032: a sequence or a VM step that could not go on or write its end.
 * In 1.4.26 its error said the person's rights end 10 minutes after the
 * press (a wait of 15 minutes in runbook 308); since BUG-033 the run
 * renews them to its own limits, so that is no longer why.
 */
export const NOT_WRITTEN =
  "interrupted: Runbooks could not go on with this run or write its end";

export interface LiveRun {
  runId: number;
  stepId: number;
  runbookId: number;
  stdout: string;
  stderr: string;
  /** Bytes of output received and kept, both streams. */
  bytes: number;
  truncated: boolean;
  startedAt: string;
  lastOutputAt: string | null;
  /** The person who pressed Stop, once someone did. */
  stoppedBy: string | null;
  /** Why the run ended early without a person, such as the plugin stopping. */
  interrupted: string | null;
  /**
   * The output is held until the run ends: the step captures a secret,
   * whose value is not known before the output is complete (1.2.0).
   */
  held: boolean;
  /** Ends the command; null until the command started. */
  stop: (() => void) | null;
  /**
   * Types into the command (1.4.6); null until the command started, and
   * for a run that got its standard input from `stdin`.
   */
  input: LiveInput | null;
  /** What was typed into it, by size only (1.4.6). */
  inputs: RunInput[];
  /** Settles when the run is finished and written. */
  done: Promise<void>;
  /**
   * 1.4.10: a sequence run. Its output streams into the item that runs
   * (itemId), and stdout and stderr above are that item's output.
   */
  sequence: boolean;
  /** The run item that runs now; null between items and for a plain run. */
  itemId: number | null;
  /** Skips the delay that runs now (1.4.10); null when none runs. */
  skipDelay: ((by: string) => Promise<void>) | null;
  /**
   * Starts the next attempt of the item that waits between two attempts
   * now (1.4.10, phase 2); null when none waits.
   */
  tryNow: ((by: string) => Promise<void>) | null;
}

/** A running command's standard input, as the input route uses it. */
export interface LiveInput {
  /** It takes input now: started, not ended, input not ended. */
  open: () => boolean;
  /**
   * Writes the text. A hidden text is hidden in the output first, so its
   * echo never shows. False when the command does not take input now.
   */
  send: (text: string, hidden: boolean) => boolean;
  /** Ends the command's input. False as for send. */
  end: () => boolean;
}

interface Entry extends LiveRun {
  dirty: boolean;
  lastFlushAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  flushing: Promise<void>;
}

/**
 * A run as the views show it: running ones carry their live output. The
 * API's Run (src/shared/api.ts): a stored run, and what it printed so far.
 */
export type ShownRun = Run;

/** A run as stored, with nothing running live in this process for it. */
export function storedRun(run: RunRow): ShownRun {
  return {
    ...run,
    running: run.status === "running",
    lastOutputAt: null,
    elapsedMs: null,
    silentMs: null,
  };
}

export type LiveRuns = ReturnType<typeof createLiveRuns>;

/**
 * `events` lets closeLost end lost runs; without it (tests of the buffer
 * alone) closeLost ends none.
 */
export function createLiveRuns(
  store: Store,
  events?: Events,
  flushMs = FLUSH_MS,
) {
  const runs = new Map<number, Entry>();
  /**
   * Steps a run or a send is working on (person-kit's claim). A Run holds
   * its step from before its run is written until the run's end is
   * written, so a running run whose step is not held and that has no entry
   * here is lost (BUG-031).
   */
  const held = new Set<number>();
  /** Lost runs being closed now, so two reads close each one once. */
  const closing = new Set<number>();

  function isLostNow(run: RunRow): boolean {
    return (
      run.status === "running" && !runs.has(run.id) && !held.has(run.stepId)
    );
  }

  const isLost = (run: RunRow) => isLostNow(run) && !closing.has(run.id);

  /**
   * Ends the runs of `list` that are lost (BUG-031): stored as running,
   * with no command in this process and no Run starting on their step.
   * They fail as interrupted with `end.error` (LOST when not given), or as
   * stopped by `end.by`, and so do their steps. Returns the runs it ended.
   */
  async function closeLost(
    list: RunRow[],
    end?: { by?: string; error?: string },
  ): Promise<RunRow[]> {
    if (!events) return [];
    const lost = list.filter(isLost);
    if (lost.length === 0) return [];
    for (const run of lost) closing.add(run.id);
    try {
      // Read again: another request may have ended one meanwhile.
      const still: RunRow[] = [];
      for (const run of lost) {
        const fresh = await store.getRun(run.id);
        if (fresh && isLostNow(fresh)) still.push(fresh);
      }
      const error = end?.error ?? LOST;
      await failRuns(store, events, still, {
        error: end?.by ? `stopped by ${end.by}; ${error}` : error,
        reason: end?.by ? "stopped" : "interrupted",
        by: end?.by ?? SYSTEM,
      });
      return still;
    } finally {
      for (const run of lost) closing.delete(run.id);
    }
  }

  function flush(entry: Entry): Promise<void> {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!entry.dirty) return entry.flushing;
    entry.dirty = false;
    entry.lastFlushAt = Date.now();
    const output = {
      stdout: entry.stdout,
      stderr: entry.stderr,
      truncated: entry.truncated,
    };
    const inputs = entry.inputs.length ? { inputs: [...entry.inputs] } : {};
    // A sequence's output belongs to the item that printed it (1.4.10).
    const itemId = entry.sequence ? entry.itemId : null;
    // As Runbooks itself (BUG-033): a flush runs in the context of the
    // output's connection, whose grant of the person's rights may be gone.
    entry.flushing = entry.flushing
      .then(() =>
        ownWork(async () => {
          if (itemId !== null) {
            await store.updateRunItem(itemId, output);
            if (entry.inputs.length) await store.updateRun(entry.runId, inputs);
          } else if (!entry.sequence) {
            await store.updateRun(entry.runId, { ...output, ...inputs });
          } else if (entry.inputs.length) {
            await store.updateRun(entry.runId, inputs);
          }
          await store.persist(true);
        }),
      )
      .catch(() => {
        // The final write at the end of the run carries everything anyway.
      });
    return entry.flushing;
  }

  function schedule(entry: Entry): void {
    entry.dirty = true;
    if (entry.timer) return;
    const wait = Math.max(0, entry.lastFlushAt + flushMs - Date.now());
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void flush(entry);
    }, wait);
  }

  return {
    start(run: {
      runId: number;
      stepId: number;
      runbookId: number;
      startedAt: string;
    }): LiveRun {
      const entry: Entry = {
        ...run,
        stdout: "",
        stderr: "",
        bytes: 0,
        truncated: false,
        lastOutputAt: null,
        stoppedBy: null,
        interrupted: null,
        held: false,
        stop: null,
        input: null,
        inputs: [],
        done: Promise.resolve(),
        sequence: false,
        itemId: null,
        skipDelay: null,
        tryNow: null,
        dirty: false,
        lastFlushAt: Date.now(),
        timer: null,
        flushing: Promise.resolve(),
      };
      runs.set(run.runId, entry);
      return entry;
    },

    output(runId: number, stream: StreamName, text: string): void {
      const entry = runs.get(runId);
      if (!entry || !text) return;
      entry[stream] += text;
      entry.bytes += Buffer.byteLength(text);
      entry.lastOutputAt = now();
      schedule(entry);
    },

    /** Output arrived but is held back: only the time is kept. */
    heard(runId: number): void {
      const entry = runs.get(runId);
      if (!entry) return;
      entry.lastOutputAt = now();
    },

    /** A person typed into it, or ended its input: by size only. */
    typed(runId: number, input: RunInput): void {
      const entry = runs.get(runId);
      if (!entry) return;
      entry.inputs.push(input);
      schedule(entry);
    },

    truncated(runId: number): void {
      const entry = runs.get(runId);
      if (!entry) return;
      entry.truncated = true;
      schedule(entry);
    },

    get: (runId: number): LiveRun | undefined => runs.get(runId),

    /**
     * A sequence's next item starts (1.4.10): its output starts empty, and
     * Stop and typing act on it.
     */
    beginItem(runId: number, itemId: number): void {
      const entry = runs.get(runId);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      entry.dirty = false;
      entry.itemId = itemId;
      entry.stdout = "";
      entry.stderr = "";
      entry.bytes = 0;
      entry.truncated = false;
      entry.lastOutputAt = null;
      entry.stop = null;
      entry.input = null;
      entry.skipDelay = null;
      entry.tryNow = null;
    },

    /** The item ended: nothing of it is live any more (1.4.10). */
    endItem(runId: number): void {
      const entry = runs.get(runId);
      if (!entry) return;
      entry.itemId = null;
      entry.stop = null;
      entry.input = null;
      entry.skipDelay = null;
      entry.tryNow = null;
    },

    byStep(stepId: number): LiveRun | undefined {
      for (const entry of runs.values()) {
        if (entry.stepId === stepId) return entry;
      }
      return undefined;
    },

    all: (): LiveRun[] => [...runs.values()],

    /**
     * Stops the timer and waits for any write in progress, so the final
     * write of the run is the last one.
     */
    async settle(runId: number): Promise<void> {
      const entry = runs.get(runId);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      entry.dirty = false;
      await entry.flushing;
    },

    /** Writes the output so far now (tests, and before a shutdown). */
    flushNow(runId: number): Promise<void> {
      const entry = runs.get(runId);
      if (!entry) return Promise.resolve();
      entry.dirty = true;
      return flush(entry);
    },

    remove(runId: number): void {
      const entry = runs.get(runId);
      if (entry?.timer) clearTimeout(entry.timer);
      runs.delete(runId);
    },

    /** Holds a step; false when it is held already. */
    hold(stepId: number): boolean {
      if (held.has(stepId)) return false;
      held.add(stepId);
      return true;
    },

    letGo(stepId: number): void {
      held.delete(stepId);
    },

    closeLost,

    /**
     * Ends a run whose runner could not write its end (BUG-031, BUG-032),
     * as Runbooks itself: nothing else would, so it would stay running.
     * Call it after the run's entry is removed and its step let go.
     */
    async closeUnfinished(runId: number, error = LOST): Promise<void> {
      await ownWork(async () => {
        const run = await store.getRun(runId);
        if (run) await closeLost([run], { error });
      });
    },

    /**
     * The periodic sweep (BUG-032): ends every lost run, as Runbooks
     * itself, so a run whose runner went away without a word ends even
     * when nobody reads its runbook. Returns the runs it ended.
     */
    sweepLost(): Promise<RunRow[]> {
      return ownWork(async () =>
        closeLost(await store.listRuns({ status: "running" })),
      );
    },

    /** The views' form of runs: live output in place of the stored part. */
    show(list: RunRow[]): ShownRun[] {
      const at = Date.now();
      return list.map((run) => {
        const entry = run.status === "running" ? runs.get(run.id) : undefined;
        if (!entry) return storedRun(run);
        const started = Date.parse(entry.startedAt);
        const last = entry.lastOutputAt
          ? Date.parse(entry.lastOutputAt)
          : started;
        if (entry.sequence) {
          // 1.4.10: the run keeps its stored output; the item that runs
          // carries what it printed so far.
          return {
            ...run,
            items: run.items?.map((item) =>
              item.id === entry.itemId
                ? {
                    ...item,
                    stdout: entry.stdout,
                    stderr: entry.stderr,
                    truncated: entry.truncated,
                    lastOutputAt: entry.lastOutputAt,
                  }
                : item,
            ),
            inputs: [...entry.inputs],
            running: true,
            outputHeld: false,
            acceptsInput: entry.input?.open() ?? false,
            lastOutputAt: entry.lastOutputAt,
            elapsedMs: Math.max(0, at - started),
            silentMs: Math.max(0, at - last),
          };
        }
        return {
          ...run,
          stdout: entry.stdout,
          stderr: entry.stderr,
          truncated: entry.truncated,
          inputs: [...entry.inputs],
          running: true,
          outputHeld: entry.held,
          acceptsInput: entry.input?.open() ?? false,
          lastOutputAt: entry.lastOutputAt,
          elapsedMs: Math.max(0, at - started),
          silentMs: Math.max(0, at - last),
        };
      });
    },
  };
}

/**
 * Runs left in `running` by a Termix that stopped: nothing will finish them,
 * so they fail, keeping the output that was written, and so do their steps
 * (a step-failed event each, reason "interrupted").
 */
export async function sweepInterrupted(
  store: Store,
  events: Events,
): Promise<number> {
  const left = await store.listRuns({ status: "running" });
  await failRuns(store, events, left, {
    error: INTERRUPTED,
    reason: "interrupted",
    by: SYSTEM,
  });
  return left.length;
}

/**
 * Fails runs that nothing will finish, keeping the output that was written,
 * and their steps (a step-failed event each, with `end.reason`).
 */
async function failRuns(
  store: Store,
  events: Events,
  list: RunRow[],
  end: { error: string; reason: FailReason; by: string },
): Promise<void> {
  if (list.length === 0) return;
  const touched = new Set<number>();
  for (const run of list) {
    const items = await store.listRunItems({ runId: run.id });
    // BUG-033: a sequence's run gets its items' output only at its end; a
    // run that ends here kept none (runbook 344, stdout empty after ten
    // attempts). It keeps what its items printed, as a run that ended does.
    const joined = items.length ? joinedOutput(items) : null;
    await store.updateRun(run.id, {
      status: "failed",
      finishedAt: now(),
      error: end.error,
      errorParts: noErrorParts(end.error),
      ...(joined
        ? {
            stdout: joined.stdout,
            stderr: joined.stderr,
            truncated: joined.cut || items.some((item) => item.truncated),
          }
        : {}),
    });
    // 1.4.10: a sequence's item that ran fails with it; items not reached
    // stay waiting, so Continue starts at the item that was cut off.
    for (const item of items) {
      if (item.status !== "running") continue;
      await store.updateRunItem(item.id, {
        status: "failed",
        finishedAt: now(),
        error: end.error,
        nextAttemptAt: null,
      });
    }
    // Phase 2: a wait's attempt that ran fails as interrupted. The owner
    // (2026-11-23): the person continues from that item; it starts again
    // at attempt 1.
    for (const attempt of await store.listRunAttempts({
      runId: run.id,
      status: "running",
    })) {
      await store.updateRunAttempt(attempt.id, {
        status: "failed",
        finishedAt: now(),
        error: end.error,
        why: "interrupted",
      });
    }
    const step = await store.getStep(run.stepId);
    // A step a person ended while the run was open (skipped it, say) keeps
    // that end (BUG-031: a sweep turned a skip into a failure).
    if (step?.status === "pending") {
      // Each runbook is touched once, after the sweep.
      await events.endStep(step, {
        status: "failed",
        reason: end.reason,
        by: end.by,
        at: now(),
        touch: false,
      });
    }
    touched.add(run.runbookId);
  }
  for (const runbookId of touched) await store.touchRunbook(runbookId);
  await store.persist();
}
