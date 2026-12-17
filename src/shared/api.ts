/**
 * What the person routes send, in one definition. The server's view
 * builders (personView, runbookSummary, amendmentView, progress, ...) are
 * typed with these, and the Runbooks tab reads them, so a field the server
 * stops sending, or one the page reads but the server never sends, fails
 * the type check on both sides.
 *
 * Shared by the server and the UI. Types only: no React and no Node here.
 */

import type { Check, CheckResult } from "./checks.js";
import type { StepCondition, WhenRule } from "./conditions.js";
import type { DecisionChoice, DecisionSpec } from "./decisions.js";
import type { VmSpec } from "./vms.js";
import type { JsonValue, SettingsResult, SettingsSpec } from "./settings.js";
import type { RecoverySpec } from "./recovery.js";
import type { ResolvedItem, RunItem, SequenceItem } from "./sequence.js";
import type { AskField, ByHand, GenerateField } from "./secret-steps.js";

export type {
  AuthorStore,
  AskField,
  ByHand,
  GenerateField,
} from "./secret-steps.js";
export type { Check, CheckResult };
export type {
  ItemStatus,
  ResolvedItem,
  RunAttempt,
  RunItem,
  SequenceItem,
} from "./sequence.js";

export type RunbookStatus = "open" | "done" | "abandoned";
/** "replaced" (1.4.0): an amendment replaced it; it counts as ended. */
export type StepStatus = "pending" | "done" | "failed" | "skipped" | "replaced";
/** Who does a step (1.4.0): a person runs it, an agent completes it. */
export type StepOwner = "person" | "agent";
/**
 * Where a step's command may run (1.4.6): either (Run or Send to terminal),
 * terminal (Send to terminal only) or run (Run only).
 */
export type RunIn = "either" | "terminal" | "run";
/** How an amendment amends its step (1.4.0). */
export type AmendKind = "replace" | "substep";
export type RunMode =
  | "exec"
  | "terminal"
  | "manual"
  | "agent"
  | "outside"
  | "secret"
  | "decision"
  | "vm"
  | "settings";
export type RunStatus = "running" | "awaiting-output" | "done" | "failed";

/** The agent and task a runbook belongs to (1.4.0), as the agent set it. */
export interface RunbookOwner {
  /** A task id, such as "T-42". */
  task?: string;
  /** An address of the agent session that the receiver understands. */
  agent?: string;
  /** Shown to the person. */
  label?: string;
}

export type StdinStream = "stdout" | "stderr";

/**
 * Where a Run takes the command's standard input from (1.2.0), as an
 * author writes it and every view shows it. `step` is a position (3) or,
 * for an amendment, its label ("3a", 1.4.0).
 */
export type StdinSource =
  | {
      from: "step";
      step: number | string;
      stream: StdinStream;
      allowFailed?: boolean;
    }
  | { from: "value"; name: string }
  | { from: "secret"; name: string }
  | { from: "secret"; library: string };

/** What a run keeps of its input: where it came from and its size only. */
export type RunStdin = StdinSource & { bytes: number };

/** What the page shows of a step's input: its source, size and start. */
export interface StdinView {
  source: StdinSource;
  /** Bytes of a step or value input; null for a secret or a problem. */
  bytes: number | null;
  /** The first characters of a step or value input; never a secret. */
  preview: string | null;
  /** Why a Run would be refused now, if it would. */
  problem: string | null;
  /**
   * 1.4.2: where to get the secret by hand, when the step that makes it (or
   * the library) is done by hand now: an engine, a path, a field, and the
   * step that makes it.
   */
  byHand?: ByHand & { step: string | null };
}

/** A secret a step captures, as the API, MCP and the page show it. */
export interface SecretState {
  name: string;
  /** The step that captures it: its position, or its label ("3a"). */
  step: number | string;
  /** Stored in OpenBao Secrets now: captured, not deleted, not expired. */
  set: boolean;
  expiresAt: string | null;
}

/** What a Make a secret or Ask for a secret step shows (1.4.2). */
export interface SecretStepView {
  kind: "generate" | "ask";
  name: string;
  /** ready: Make it or Save; by-hand: instructions and Done or Failed. */
  mode: "ready" | "by-hand";
  /** Why it is done by hand, when it is. */
  reason: string | null;
  /** Where the person keeps the value by hand, in OpenBao or Vault. */
  byHand: ByHand;
  /** For the runbook's secrets: whether it is stored now, and until when. */
  set: boolean;
  expiresAt: string | null;
}

/** The secrets a run read or stored, by name. Never their values. */
export interface RunSecrets {
  used: string[];
  captured: Array<{ name: string; expiresAt: string }>;
  /**
   * The secret a Make a secret or Ask for a secret step made or saved
   * (1.4.2): its name, how, and where it went. Never the value.
   */
  made?: {
    name: string;
    how: "made" | "saved";
    store: "runbook" | "library" | "app";
    /** "mine/db", "web/host-1#token"; null for the runbook's secrets. */
    where: string | null;
    expiresAt: string | null;
  };
}

/**
 * One input a person typed into a running command (1.4.6), or End input:
 * when, how many characters, and whether it was hidden. Never the text.
 */
export interface RunInput {
  at: string;
  /** Null for anyone but the person who typed (BUG-010). */
  chars: number | null;
  hidden: boolean;
  /** The person ended the command's input (EOF, or Ctrl-D with a pty). */
  ended: boolean;
}

/** A run as it is stored, and as the routes that end a run send it. */
export interface RunRecord {
  id: number;
  stepId: number;
  runbookId: number;
  mode: RunMode;
  status: RunStatus;
  /** Null for a manual or agent run: Termix ran nothing on a host. */
  hostId: number | null;
  command: string;
  commandHash: string;
  userId: string;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  stdout: string | null;
  stderr: string | null;
  truncated: boolean;
  timedOut: boolean;
  pastedOutput: string | null;
  error: string | null;
  captured: Record<string, string>;
  /** One result per check of the step; null when they were not tested. */
  checks: CheckResult[] | null;
  /** The source and size of the standard input it got; null for none. */
  stdin: RunStdin | null;
  /** Secrets it read or stored, by name; null for none. */
  secrets: RunSecrets | null;
  /** A manual run's note, from the step's notes (1.2.0). */
  note: string | null;
  /** Seconds of the wait still left when it started anyway (1.2.0). */
  startedEarlySeconds: number | null;
  /** What the person typed into it, by size only (1.4.6); empty for none. */
  inputs: RunInput[];
  /** The parts that `error` was made from (1.4.6); null for none or older. */
  errorParts: RunErrorParts | null;
  /**
   * Where a terminal run's pasted output came from (1.4.10); null for no
   * pasted output, and for runs from before.
   */
  outputSource: OutputSource | null;
  /**
   * 1.4.15: a settings step's request, the values before and after, and
   * how it went; null on any other run.
   */
  settings: SettingsResult | null;
  /**
   * 1.4.10: a sequence step's run has one record per item, in order;
   * absent on any other run. The run's stdout and stderr are the items'
   * output joined, once it ended.
   */
  items?: RunItem[];
}

/**
 * Where a terminal run's pasted output came from (1.4.10): `pasted` by the
 * person, `captured` from the terminal by Send to terminal and kept as
 * read, or `captured-edited`, read from the terminal and then changed by
 * the person before Mark done.
 */
export type OutputSource = "pasted" | "captured" | "captured-edited";

export const OUTPUT_SOURCES: readonly OutputSource[] = [
  "pasted",
  "captured",
  "captured-edited",
];

/**
 * Why a run failed, in parts (BUG-014): Termix's own words apart from the
 * capture and secret names the author wrote, so that agents get an error
 * built from them, never a whole text masked after the fact.
 */
export interface RunErrorParts {
  /** Termix's words: a stop, an interruption, an exec error; or null. */
  message: string | null;
  /** Secret captures that found no match. */
  secretsMissing: string[];
  /** A secret capture that could not be stored, and why. */
  secretNotStored: { name: string; why: string } | null;
  /** Captures whose pattern did not finish in time. */
  slowCaptures: string[];
}

/** A run as a runbook shows it: with what a running command printed. */
export interface Run extends RunRecord {
  /** The command is running now; stdout and stderr are what arrived so far. */
  running: boolean;
  /** When the running command last printed anything. */
  lastOutputAt: string | null;
  /** For a running run: time since it started, as the server saw it. */
  elapsedMs: number | null;
  /** For a running run: time since its last output (or start). */
  silentMs: number | null;
  /** The output shows only when the run ends: it captures a secret. */
  outputHeld?: boolean;
  /**
   * For a running run (1.4.6): the person who started it can type into it
   * now. False before the command started, after End input, and for a run
   * that got its standard input from `stdin`.
   */
  acceptsInput?: boolean;
}

/** A run in a 409 repeat answer: who ran it, when, and how it ended. */
export interface RunSummary {
  runId: number;
  stepId: number;
  runbookId: number;
  /** The same step ran, not only the same command on the same host. */
  sameStep: boolean;
  mode: RunMode;
  status: RunStatus;
  userId: string;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
}

/** How an agent amended a step (1.4.0), shown on the new step. */
export interface StepAmendment {
  kind: AmendKind;
  reason: string;
  /** The token name of the agent. */
  by: string;
  /** The step it amends. */
  stepId: number | null;
  stepLabel: string | null;
  /** For a fixed version: the command it replaces, shown struck through. */
  oldCommand: string | null;
}

/** What a step shows of amendments (1.4.0). */
export interface AmendmentView {
  /** "3", or "3a" for an amendment. */
  label: string;
  /** How an agent amended it; null when it is not an amendment. */
  amendment: StepAmendment | null;
  /** The step that replaced it, while it is replaced. */
  replacedBy: { id: number; label: string } | null;
}

/** A step a wait or an order question names. */
export interface StepName {
  id: number;
  position: number;
  /** "3", or "3a" for an amendment. */
  label: string;
  title: string;
}

/** The wait a step asks for after the step before it, as the server saw it. */
export interface StepWait {
  /** The step before this one, whose end starts the timer. */
  previous: StepName;
  seconds: number;
  reason: string | null;
  /** Whether the previous step has ended; no timer runs before it has. */
  previousEnded: boolean;
  /** When the wait is over; null until the previous step ended. */
  until: string | null;
  /** Milliseconds still to wait, 0 when over or not started. */
  remainingMs: number;
}

/** A "sent" event on a step: who sent it to the agent, when, the note. */
export interface SentToAgent {
  id: number;
  createdBy: string;
  createdAt: string;
  note: string | null;
}

/** A step as the Termix UI shows it. */
export interface Step extends AmendmentView {
  id: number;
  runbookId: number;
  position: number;
  /** 1.4.0: the letter of an amendment (3a); null for a step that is not one. */
  suffix: string | null;
  /** 1.4.0: where the person runs the command outside Termix; null if not. */
  where: string | null;
  title: string;
  body: string;
  hostId: number | null;
  hostName: string | null;
  command: string | null;
  resolvedCommand: string | null;
  commandHash: string | null;
  /** Names the command and its checks use that have no value: it cannot run. */
  missing: string[];
  expect: string;
  /** 1.4.3: body, expect and where with their values filled in. */
  resolvedBody: string;
  resolvedExpect: string;
  resolvedWhere: string | null;
  /** 1.4.3: names body, expect and where use that have no value. */
  textMissing: string[];
  captures: Array<{ name: string; pattern: string }>;
  /** 1.4.6: Run and Send to terminal, or only one of them. */
  runIn: RunIn;
  /** 1.4.6: why, in one line, for the person; null when not given. */
  runInReason: string | null;
  /** 1.4.6: Run opens a terminal (pty), so programs like sudo can ask. */
  interactive: boolean;
  /** 1.4.6: when the step is needed, steps by number; null: always. */
  when: WhenRule | null;
  /** 1.4.6: what its rule says now; null for a step without one. */
  condition: StepCondition | null;
  /** Rules tested on the output when a run ends. */
  checks: Check[];
  /** The checks with their values filled in (BUG-007); a name with no value stays as written. */
  resolvedChecks: Check[];
  hideOutputFromAgents: boolean;
  status: StepStatus;
  skipReason: string | null;
  ownerNote: string;
  timeoutMs: number | null;
  waitAfterPreviousSeconds: number | null;
  waitReason: string | null;
  /** Null when the step asks for no wait or is the first step. */
  wait: StepWait | null;
  /** Where a Run takes standard input from; null for none. */
  stdin: StdinView | null;
  /** Secrets a run takes from the output, by name and pattern. */
  secretCaptures: Array<{ name: string; pattern: string }>;
  /** Why a step that captures secrets cannot run now. */
  secretsProblem: string | null;
  /** Who does it: a person runs it, an agent completes it (1.4.0). */
  owner: StepOwner;
  /** 1.4.2: Make a secret; null on any other step. */
  generate: GenerateField | null;
  /** 1.4.2: Ask for a secret; null on any other step. */
  ask: AskField | null;
  /** 1.4.2: what a secret step shows; null on any other step. */
  secretStep: SecretStepView | null;
  /** 1.4.6: a Decision step's options; null on any other step. */
  decision: DecisionSpec | null;
  /** 1.4.6: what the person chose, while the step is done; else null. */
  choice: DecisionChoice | null;
  /**
   * 1.4.6: steps whose when rule reads this decision and that already ran
   * (D8: Reopen names them).
   */
  decisionRan: StepName[];
  /** 1.4.7: a VM step's action through HAW; null on any other step. */
  vm: VmSpec | null;
  /** 1.4.10: a sequence step's items as written; null on any other step. */
  sequence: SequenceItem[] | null;
  /**
   * 1.4.10: the items with their values filled in, as one Run runs them; a
   * name an earlier item captures stays as written until it ran.
   */
  resolvedSequence: ResolvedItem[] | null;
  /** 1.4.10: the folder the command or each run item starts in. */
  workdir: string | null;
  /** 1.4.7: the VM host's name in Termix; null on any other step. */
  vmHostName: string | null;
  /**
   * 1.4.7: why a VM step cannot run now, known without asking HAW (HAW is
   * not there); null when it may. The card asks HAW for the rest.
   */
  vmProblem: string | null;
  /** 1.4.15: a settings step's plugin, scope and values; null otherwise. */
  settings: SettingsSpec | null;
  /**
   * 1.4.15: the values with the runbook's values filled in, as Apply
   * writes them; null on any other step. A name with no value stays as
   * written and is in `missing`.
   */
  resolvedSettings: Record<string, JsonValue> | null;
  /**
   * 1.4.15: what the person approves when they press Apply: the plugin,
   * the scope and the filled values. Null while a value is missing.
   */
  settingsHash: string | null;
  /**
   * 1.4.15: why Apply is refused before core is asked: a value of a step
   * hidden from agents, or a secret's name; null when it may apply.
   */
  settingsProblem: string | null;
  /**
   * 1.4.24: a recovery step's reason; null on any other step. It is never
   * the next step, and it runs only once the person armed it.
   */
  recovery: RecoverySpec | null;
  /** Each time a person sent it to the agent, newest first (1.4.0). */
  sent: SentToAgent[];
  revision: number;
  runs: Run[];
}

export interface Progress {
  done: number;
  failed: number;
  total: number;
  /** 1.4.6: pending steps whose when rule does not hold; they count as ended. */
  notNeeded: number;
}

/** A runbook's own fields and progress, in every view of it. */
export interface RunbookSummary {
  id: number;
  title: string;
  status: RunbookStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  /** The folder the list shows it in (1.4.10); null: No folder. */
  folder: string | null;
  progress: Progress;
  /** Amendments that have not run yet (1.4.0): the list shows "amended". */
  amendedPending: number;
}

/** A runbook in GET /runbooks. */
export interface RunbookListEntry extends RunbookSummary {
  /** The kind of the next step (1.4.1), null when none is pending. */
  nextKind: string | null;
}

/** A value a command gets: the author's, or captured from a run. */
export interface EffectiveValue {
  name: string;
  value: string;
  source: "author" | "capture";
  stepId?: number;
  runId?: number;
}

/** The whole runbook as the Termix UI shows it. */
export interface Runbook extends RunbookSummary {
  summary: string;
  values: Record<string, string>;
  effectiveValues: EffectiveValue[];
  nextStepId: number | null;
  /** Who the runbook belongs to; null when the agent did not say. */
  owner: RunbookOwner | null;
  /** The owner's label, or the name of the token that made it. */
  agentLabel: string;
  /** Whether agent notifications are on. */
  notifyEnabled: boolean;
  /** Notifications are on and the runbook has an owner: Send to agent. */
  canSendToAgent: boolean;
  /** Whether the OpenBao Secrets service is there. */
  secretsAvailable: boolean;
  /** Every secret the steps capture: never a value. */
  secrets: SecretState[];
  /**
   * Who closed it and when (1.4.17), from its newest runbook-done event,
   * for the built-in Finish card. Null while it is open, or with no event.
   */
  closed: RunbookClosed | null;
  steps: Step[];
}

/** Who marked a runbook done or abandoned, and when. */
export interface RunbookClosed {
  by: string;
  at: string;
}

/** A host a token may name, as the person saw it when they chose it. */
export interface TokenHost {
  id: number;
  name: string | null;
  address: string;
  folder: string | null;
  /**
   * Whether the host took SSH when it was last checked. Snapshots from
   * before 1.0.1 have no flag and count as SSH until checked; a host marked
   * false is never offered to agents.
   */
  ssh?: boolean;
  /**
   * HAW's view of the host (1.4.7), read as the person who saved the
   * token's hosts. Agents read VM hosts and VM names from this copy: an
   * agent request has no acting user, so it cannot ask HAW itself. Absent
   * on hosts saved before 1.4.7.
   */
  vm?: TokenHostVm;
  /**
   * The host's Termix tags named it a Windows host when the token's hosts
   * were saved (1.4.10, phase 3): steps for it may not hold the Linux-only
   * events. Absent when not known.
   */
  windows?: boolean;
}

/** A VM on a token host, as HAW listed it when the hosts were saved. */
export interface TokenVm {
  name: string;
  cpus: number;
  memoryMB: number;
  /** Inside the host's name pattern. */
  allowed: boolean;
  /** On the host's protect list: never stopped from HAW. */
  protected: boolean;
}

/** What HAW said about a token host when a person saved the hosts. */
export interface TokenHostVm {
  /** When Runbooks read HAW. */
  readAt: string;
  /** Whether HAW manages the host; null when HAW could not say. */
  managed: boolean | null;
  /** Why HAW could not say, or could not list the VMs. */
  reason?: string;
  /** The verbs `vmctl info` listed (managed hosts). */
  verbs?: string[];
  /** When HAW last read the host (managed hosts). */
  lastCheckedAt?: string | null;
  /** The VMs then, or null when HAW could not list them. No live state. */
  vms?: TokenVm[] | null;
}

/** An agent token as GET /tokens shows it: never its hash. */
export interface TokenInfo {
  id: number;
  name: string;
  prefix: string;
  createdBy: string;
  hosts: TokenHost[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/**
 * The 409 answers the page asks the person about before it sends a run or
 * a secret again: a repeat, a wait timer, an earlier step still pending,
 * and a step that changed. `error` says it in words.
 */
export type ConflictBody = { error: string } & (
  | RepeatConflict
  | WaitConflict
  | OrderConflict
  | StaleConflict
  | NotNeededConflict
  | ForceConflict
  | RecoveryConflict
);

/** 1.4.15: what opening a settings step's run answers. */
export interface SettingsOpened {
  run: Run;
}

/**
 * 1.4.23: what a check of a settings step answers: every gate passed (or
 * the person said yes to it), and no run is open yet.
 */
export interface SettingsChecked {
  ok: true;
}

/** 1.4.7: what a VM step's button answers. */
export interface VmPressed {
  run: Run;
  /** The console's Remote Desktop host, for a console; else null. */
  consoleHost: { id: number; name: string } | null;
}

/**
 * 1.4.7: a VM step with force turns off or resets the VM without its guest;
 * the person confirms it on its own (H5).
 */
export interface ForceConflict {
  code: "force";
  action: "stop" | "restart";
  name: string;
}

/**
 * 1.4.24: a recovery step the person did not arm. The page asks with the
 * reason, and sends confirmRecovery only from an armed card.
 */
export interface RecoveryConflict {
  code: "recovery";
  step: StepName;
  reason: string;
}

/** 1.4.6: the step's when rule says it is not needed; ask "Run anyway?". */
export interface NotNeededConflict {
  code: "not-needed";
  /** The rule in words. */
  rule: string;
  /** Why it does not hold now. */
  reason: string;
}

export interface RepeatConflict {
  code: "repeat";
  /** The run before; null for a secret step that ended without one. */
  repeat: RunSummary | null;
}

export interface WaitConflict {
  code: "wait";
  remainingSeconds: number;
  reason: string | null;
  waitUntil: string | null;
  previous: StepName;
}

export interface OrderConflict {
  code: "order";
  /** The earlier steps still pending, in order. */
  blocking: StepName[];
}

export interface StaleConflict {
  code: "stale";
}
