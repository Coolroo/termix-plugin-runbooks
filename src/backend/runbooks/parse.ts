/**
 * The checks on what an author may write: a runbook's fields and a step's,
 * and the shape each kind of step must have. Shared by the person routes,
 * the agent routes and the MCP tools.
 */

import type {
  NewStep,
  RunbookOwner,
  RunbookStatus,
  RunIn,
  StepOwner,
} from "./store/types.js";
import {
  checkCaptures,
  checkValues,
  type Capture,
  type Values,
} from "../values/values.js";
import { checksProblem, normalizeCheck, type Check } from "../checks/checks.js";
import {
  normalizeStdin,
  stdinProblem,
  type StdinSource,
} from "../running/stdin.js";
import {
  parseAsk,
  parseGenerate,
  type AskSpec,
  type GenerateSpec,
} from "../../shared/secret-steps.js";
import { isOneLine } from "../../shared/names.js";
import { DEFAULT_TIMEOUT_MS } from "../../shared/limits.js";
import { parseDecision, type DecisionSpec } from "../../shared/decisions.js";
import { parseVm, type VmSpec } from "../../shared/vms.js";
import { parseSettings, type SettingsSpec } from "../../shared/settings.js";
import { parseRecovery, type RecoverySpec } from "../../shared/recovery.js";
import { InputError } from "../core/errors.js";
import { strictObject } from "../core/parse.js";
import { secretCapturesProblem } from "../secrets/secret-view.js";
import {
  normalizeWhen,
  RuleError,
  type WhenRule,
} from "../conditions/conditions.js";
import type { SequenceItem } from "../../shared/sequence.js";
import { sleepProblem } from "./no-sleep.js";
import { parseSequence, parseWorkdir } from "./sequence-parse.js";

/**
 * A step as an author writes it: stdin and when name earlier steps by
 * number.
 */
export type AuthorStep = Omit<NewStep, "stdin" | "when"> & {
  stdin: StdinSource | null;
  when?: WhenRule | null;
};

const RUNBOOK_STATUSES: RunbookStatus[] = ["open", "done", "abandoned"];

export const LIMITS = {
  title: 200,
  summary: 50_000,
  body: 50_000,
  expect: 20_000,
  command: 32_000,
  ownerNote: 20_000,
  stepsPerRunbook: 200,
  timeoutDefault: DEFAULT_TIMEOUT_MS,
  timeoutMin: 1_000,
  timeoutMax: 600_000,
  waitMin: 1,
  waitMax: 86_400,
  waitReason: 500,
  ownerTask: 64,
  ownerAgent: 200,
  ownerLabel: 80,
  agentNote: 2_000,
  agentOutputBytes: 65_536,
  amendReason: 500,
  where: 80,
  runInReason: 200,
};

const STEP_OWNERS: StepOwner[] = ["person", "agent"];
const RUN_IN: RunIn[] = ["either", "terminal", "run"];

/** A runbook holds at most LIMITS.stepsPerRunbook steps, amendments too. */
export function checkStepCount(count: number): void {
  if (count > LIMITS.stepsPerRunbook) {
    throw new InputError(
      `a runbook may have at most ${LIMITS.stepsPerRunbook} steps`,
    );
  }
}

function text(
  value: unknown,
  field: string,
  max: number,
  options: { required?: boolean } = {},
): string {
  if (value === undefined || value === null) {
    if (options.required) throw new InputError(`${field} is required`);
    return "";
  }
  if (typeof value !== "string") {
    throw new InputError(`${field} must be a string`);
  }
  if (options.required && value.trim() === "") {
    throw new InputError(`${field} is required`);
  }
  if (value.length > max) {
    throw new InputError(`${field} is longer than ${max} characters`);
  }
  return value;
}

export function parseTitle(value: unknown): string {
  return text(value, "title", LIMITS.title, { required: true }).trim();
}

export function parseSummary(value: unknown): string {
  return text(value, "summary", LIMITS.summary);
}

export function parseValues(value: unknown): Values {
  if (value === undefined) return {};
  const problem = checkValues(value);
  if (problem) throw new InputError(problem);
  return { ...(value as Values) };
}

/**
 * Who a runbook belongs to: { task?, agent?, label? }, each a short string.
 * Null (or an object with nothing in it) clears it.
 */
export function parseOwner(value: unknown): RunbookOwner | null {
  if (value === null || value === undefined) return null;
  const limits = {
    task: LIMITS.ownerTask,
    agent: LIMITS.ownerAgent,
    label: LIMITS.ownerLabel,
  } as const;
  const raw = strictObject(value, Object.keys(limits), {
    notObject: "owner must be an object { task, agent, label } or null",
    field: "owner",
  });
  const out: RunbookOwner = {};
  for (const key of Object.keys(limits) as Array<keyof typeof limits>) {
    const field = raw[key];
    if (field === undefined || field === null) continue;
    const given = text(field, `owner.${key}`, limits[key]).trim();
    if (!isOneLine(given)) {
      throw new InputError(`owner.${key} must not contain control characters`);
    }
    if (given) out[key] = given;
  }
  return Object.keys(out).length ? out : null;
}

export function parseStatus(value: unknown): RunbookStatus {
  if (!RUNBOOK_STATUSES.includes(value as RunbookStatus)) {
    throw new InputError(
      `status must be one of ${RUNBOOK_STATUSES.join(", ")}`,
    );
  }
  return value as RunbookStatus;
}

/** The fields a step as an author writes it may have. */
const STEP_FIELDS = [
  "title",
  "body",
  "hostId",
  "command",
  "expect",
  "captures",
  "hideOutputFromAgents",
  "timeoutMs",
  "checks",
  "waitAfterPreviousSeconds",
  "waitReason",
  "stdin",
  "secretCaptures",
  "owner",
  "where",
  "generate",
  "ask",
  "runIn",
  "runInReason",
  "when",
  "decision",
  "interactive",
  "vm",
  "sequence",
  "workdir",
  "settings",
  "recovery",
];

/**
 * A step as an author writes it. `partial` allows leaving fields out (an
 * edit); the result then holds only the fields that were given. `banSleep`
 * (1.4.10, on unless the admin turned it off) refuses a command that waits
 * a fixed time (no-sleep.ts).
 */
export function parseStepInput(
  input: unknown,
  options: { partial?: boolean; banSleep?: boolean } = {},
): Partial<AuthorStep> {
  const banSleep = options.banSleep ?? true;
  const raw = strictObject(input, STEP_FIELDS, {
    notObject: "a step must be an object",
    field: "step",
  });
  const out: Partial<AuthorStep> = {};
  const has = (key: string) =>
    !options.partial || Object.prototype.hasOwnProperty.call(raw, key);

  if (has("title")) out.title = parseTitle(raw.title);
  if (has("owner")) {
    const owner = raw.owner ?? "person";
    if (!STEP_OWNERS.includes(owner as StepOwner)) {
      throw new InputError('owner must be "person" or "agent"');
    }
    out.owner = owner as StepOwner;
  }
  if (has("body")) out.body = text(raw.body, "body", LIMITS.body);
  if (has("expect")) out.expect = text(raw.expect, "expect", LIMITS.expect);
  if (has("hostId")) {
    const hostId = raw.hostId;
    if (hostId === null || hostId === undefined) out.hostId = null;
    else if (Number.isInteger(hostId) && (hostId as number) > 0) {
      out.hostId = hostId as number;
    } else throw new InputError("hostId must be a positive integer or null");
  }
  if (has("command")) {
    const command = raw.command;
    if (command === null || command === undefined || command === "") {
      out.command = null;
    } else {
      const value = text(command, "command", LIMITS.command);
      if (value.trim() === "") out.command = null;
      else if (value.includes("\0")) {
        throw new InputError("command must not contain NUL characters");
      } else {
        const problem = banSleep ? sleepProblem(value, "command") : null;
        if (problem) throw new InputError(problem, 400, { code: "sleep" });
        out.command = value;
      }
    }
  }
  if (has("where")) {
    const where = raw.where;
    if (where === null || where === undefined || where === "") {
      out.where = null;
    } else {
      const value = text(where, "where", LIMITS.where).trim();
      if (!isOneLine(value)) {
        throw new InputError("where must be one line");
      }
      out.where = value === "" ? null : value;
    }
  }
  if (has("captures")) {
    const captures = raw.captures ?? [];
    const problem = checkCaptures(captures);
    if (problem) throw new InputError(problem);
    out.captures = (captures as Capture[]).map(({ name, pattern }) => ({
      name,
      pattern,
    }));
  }
  if (has("secretCaptures")) {
    const captures = raw.secretCaptures ?? [];
    const problem = secretCapturesProblem(captures);
    if (problem) throw new InputError(problem);
    out.secretCaptures = (captures as Capture[]).map(({ name, pattern }) => ({
      name,
      pattern,
    }));
  }
  if (has("waitAfterPreviousSeconds")) {
    const wait = raw.waitAfterPreviousSeconds;
    if (wait === null || wait === undefined)
      out.waitAfterPreviousSeconds = null;
    else if (
      Number.isInteger(wait) &&
      (wait as number) >= LIMITS.waitMin &&
      (wait as number) <= LIMITS.waitMax
    ) {
      out.waitAfterPreviousSeconds = wait as number;
    } else {
      throw new InputError(
        `waitAfterPreviousSeconds must be an integer from ${LIMITS.waitMin} to ${LIMITS.waitMax}`,
      );
    }
  }
  if (has("waitReason")) {
    const reason = raw.waitReason;
    if (reason === null || reason === undefined || reason === "") {
      out.waitReason = null;
    } else {
      const value = text(reason, "waitReason", LIMITS.waitReason).trim();
      out.waitReason = value === "" ? null : value;
    }
  }
  if (has("checks")) {
    const checks = raw.checks ?? [];
    const problem = checksProblem(checks);
    if (problem) throw new InputError(problem);
    out.checks = (checks as Check[]).map(normalizeCheck);
  }
  if (has("stdin")) {
    if (raw.stdin === null || raw.stdin === undefined) out.stdin = null;
    else {
      const problem = stdinProblem(raw.stdin);
      if (problem) throw new InputError(problem);
      out.stdin = normalizeStdin(raw.stdin);
    }
  }
  if (has("generate")) {
    if (raw.generate === null || raw.generate === undefined) {
      out.generate = null;
    } else {
      try {
        out.generate = parseGenerate(raw.generate);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("ask")) {
    if (raw.ask === null || raw.ask === undefined) out.ask = null;
    else {
      try {
        out.ask = parseAsk(raw.ask);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("runIn")) {
    const runIn = raw.runIn ?? "either";
    if (!RUN_IN.includes(runIn as RunIn)) {
      throw new InputError(`runIn must be one of ${RUN_IN.join(", ")}`);
    }
    out.runIn = runIn as RunIn;
  }
  if (has("runInReason")) {
    const reason = raw.runInReason;
    if (reason === null || reason === undefined || reason === "") {
      out.runInReason = null;
    } else {
      const value = text(reason, "runInReason", LIMITS.runInReason).trim();
      if (!isOneLine(value)) {
        throw new InputError("runInReason must be one line");
      }
      out.runInReason = value === "" ? null : value;
    }
  }
  if (has("when")) {
    if (raw.when === null || raw.when === undefined) out.when = null;
    else {
      try {
        out.when = normalizeWhen(raw.when);
      } catch (error) {
        if (error instanceof RuleError) throw new InputError(error.message);
        throw error;
      }
    }
  }
  if (has("decision")) {
    if (raw.decision === null || raw.decision === undefined) {
      out.decision = null;
    } else {
      try {
        out.decision = parseDecision(raw.decision);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("vm")) {
    if (raw.vm === null || raw.vm === undefined) out.vm = null;
    else {
      try {
        out.vm = parseVm(raw.vm);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("settings")) {
    if (raw.settings === null || raw.settings === undefined) {
      out.settings = null;
    } else {
      try {
        out.settings = parseSettings(raw.settings);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("recovery")) {
    if (raw.recovery === null || raw.recovery === undefined) {
      out.recovery = null;
    } else {
      try {
        out.recovery = parseRecovery(raw.recovery);
      } catch (error) {
        throw new InputError((error as Error).message);
      }
    }
  }
  if (has("interactive")) {
    const interactive = raw.interactive ?? false;
    if (typeof interactive !== "boolean") {
      throw new InputError("interactive must be true or false");
    }
    out.interactive = interactive;
  }
  if (has("sequence")) {
    out.sequence = parseSequence(raw.sequence, {
      banSleep,
      commandMax: LIMITS.command,
      timeoutMin: LIMITS.timeoutMin,
      timeoutMax: LIMITS.timeoutMax,
    });
  }
  if (has("workdir")) out.workdir = parseWorkdir(raw.workdir);
  if (has("hideOutputFromAgents")) {
    const hide = raw.hideOutputFromAgents ?? false;
    if (typeof hide !== "boolean") {
      throw new InputError("hideOutputFromAgents must be true or false");
    }
    out.hideOutputFromAgents = hide;
  }
  if (has("timeoutMs")) {
    const timeout = raw.timeoutMs;
    if (timeout === null || timeout === undefined) out.timeoutMs = null;
    else if (
      Number.isInteger(timeout) &&
      (timeout as number) >= LIMITS.timeoutMin &&
      (timeout as number) <= LIMITS.timeoutMax
    ) {
      out.timeoutMs = timeout as number;
    } else {
      throw new InputError(
        `timeoutMs must be an integer from ${LIMITS.timeoutMin} to ${LIMITS.timeoutMax}`,
      );
    }
  }
  return out;
}

/** A full new step, after parseStepInput without `partial`. */
export function completeStep(parsed: Partial<AuthorStep>): AuthorStep {
  const step: AuthorStep = {
    title: parsed.title!,
    body: parsed.body ?? "",
    hostId: parsed.hostId ?? null,
    command: parsed.command ?? null,
    expect: parsed.expect ?? "",
    captures: parsed.captures ?? [],
    secretCaptures: parsed.secretCaptures ?? [],
    hideOutputFromAgents: parsed.hideOutputFromAgents ?? false,
    timeoutMs: parsed.timeoutMs ?? null,
    checks: parsed.checks ?? [],
    waitAfterPreviousSeconds: parsed.waitAfterPreviousSeconds ?? null,
    waitReason: parsed.waitReason ?? null,
    stdin: parsed.stdin ?? null,
    owner: parsed.owner ?? "person",
    where: parsed.where ?? null,
    generate: parsed.generate ?? null,
    ask: parsed.ask ?? null,
    runIn: parsed.runIn ?? "either",
    runInReason: parsed.runInReason ?? null,
    when: parsed.when ?? null,
    decision: parsed.decision ?? null,
    interactive: parsed.interactive ?? false,
    vm: parsed.vm ?? null,
    sequence: parsed.sequence ?? null,
    workdir: parsed.workdir ?? null,
    settings: parsed.settings ?? null,
    recovery: parsed.recovery ?? null,
  };
  checkStepShape(step);
  return step;
}

/**
 * A command needs a host to run on, captures and checks need a command, and
 * a value check names one of the step's captures. An agent step is never run
 * by Termix: its command only says what the agent will run, and its checks
 * test the output the agent hands in.
 */
export function checkStepShape(step: {
  hostId: number | null;
  command: string | null;
  captures: Capture[];
  checks?: Check[];
  waitAfterPreviousSeconds?: number | null;
  waitReason?: string | null;
  stdin?: unknown;
  secretCaptures?: Capture[];
  owner?: StepOwner;
  where?: string | null;
  generate?: GenerateSpec | null;
  ask?: AskSpec | null;
  runIn?: RunIn;
  runInReason?: string | null;
  decision?: DecisionSpec | null;
  interactive?: boolean;
  hideOutputFromAgents?: boolean;
  timeoutMs?: number | null;
  vm?: VmSpec | null;
  sequence?: SequenceItem[] | null;
  workdir?: string | null;
  settings?: SettingsSpec | null;
  recovery?: RecoverySpec | null;
}): void {
  // 1.4.24: a way back is armed and run by a person, never by an agent.
  if (step.recovery && step.owner === "agent") {
    throw new InputError(
      "a recovery step is for a person: they arm it before it runs; leave out owner",
    );
  }
  if (step.settings) {
    checkSettingsShape(step);
    return;
  }
  if (step.sequence) {
    checkSequenceShape(step);
    return;
  }
  checkWorkdirShape(step);
  checkRunInShape(step);
  checkInteractiveShape(step);
  if (step.vm) {
    checkVmShape(step);
    return;
  }
  if (step.decision) {
    checkDecisionShape(step);
    return;
  }
  if (step.generate || step.ask) {
    checkSecretStepShape(step);
    return;
  }
  if (step.owner === "agent") {
    if (step.where) {
      throw new InputError(
        "where is for a person's step: an agent step's command needs no host",
      );
    }
    checkAgentStepShape(step);
    return;
  }
  if (step.where) {
    checkOutsideStepShape(step);
    return;
  }
  if ((step.secretCaptures ?? []).length > 0 && step.command === null) {
    throw new InputError(
      "secretCaptures need a command whose output they read",
    );
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
  if (step.command !== null && step.hostId === null) {
    throw new InputError(
      "a step with a command needs a hostId, or where for a command the person runs outside Termix",
    );
  }
  if (step.stdin && step.command === null) {
    throw new InputError("stdin needs a command that reads it");
  }
  if (step.captures.length > 0 && step.command === null) {
    throw new InputError("captures need a command whose output they read");
  }
  const checks = step.checks ?? [];
  if (checks.length > 0 && step.command === null) {
    throw new InputError("checks need a command whose output they read");
  }
  const problem = checksProblem(
    checks,
    step.captures.map((capture) => capture.name),
  );
  if (problem) throw new InputError(problem);
}

/**
 * A sequence step (1.4.10): a person's step Termix runs on a host, item
 * after item. What a step-level field did for one command belongs to the
 * run items now (checks, captures, timeoutMs, interactive), and what one
 * Run cannot give a list of commands is refused: standard input, secret
 * captures and Send to terminal.
 */
function checkSequenceShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (step.owner === "agent") {
    throw new InputError(
      "a sequence is for a person's step that Termix runs: an agent step has one command, the one you run",
    );
  }
  const extra: Array<[boolean, string]> = [
    [
      step.command !== null,
      "command (a sequence step has its commands in run items)",
    ],
    [Boolean(step.where), "where"],
    [Boolean(step.vm), "vm"],
    [Boolean(step.decision), "decision"],
    [Boolean(step.generate || step.ask), "generate or ask"],
    [Boolean(step.stdin), "stdin (give it to a step with one command)"],
    [
      (step.secretCaptures ?? []).length > 0,
      "secretCaptures (give them to a step with one command)",
    ],
    [
      step.captures.length > 0,
      "captures (put them on the run item whose output they read)",
    ],
    [
      (step.checks ?? []).length > 0,
      "checks (put them on the run item whose output they read)",
    ],
    [step.timeoutMs != null, "timeoutMs (put it on the run items)"],
    [
      Boolean(step.interactive),
      "interactive (put it on the run item that asks)",
    ],
  ];
  const found = extra.find(([present]) => present);
  if (found) throw new InputError(`a sequence step cannot have ${found[1]}`);
  if (step.hostId === null) {
    throw new InputError(
      "a sequence needs a hostId: the host its run items run on",
    );
  }
  if (step.runIn === "terminal") {
    throw new InputError(
      'runIn "terminal" needs a step with one command: Send to terminal cannot run delays or several items',
    );
  }
  if (step.runInReason && (step.runIn ?? "either") === "either") {
    throw new InputError('runInReason needs runIn "terminal" or "run"');
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
}

/**
 * A workdir (1.4.10) is where a command Termix runs on a host starts: a
 * step with a host and a command, or a sequence.
 */
function checkWorkdirShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (!step.workdir) return;
  if (
    step.owner === "agent" ||
    step.where ||
    step.hostId === null ||
    step.command === null
  ) {
    throw new InputError(
      "workdir needs a command Termix runs on a host: a step with hostId and command, or a sequence",
    );
  }
}

/**
 * Only a step Termix runs, on a host, may refuse Run or Send to terminal
 * (1.4.6), and Send to terminal cannot give a command its standard input.
 */
function checkRunInShape(step: Parameters<typeof checkStepShape>[0]): void {
  const runIn = step.runIn ?? "either";
  if (step.runInReason && runIn === "either") {
    throw new InputError('runInReason needs runIn "terminal" or "run"');
  }
  if (runIn === "either") return;
  if (
    step.owner === "agent" ||
    step.where ||
    step.generate ||
    step.ask ||
    step.command === null
  ) {
    throw new InputError(
      `runIn "${runIn}" needs a command Termix runs on a host: leave it out for an agent step, a step run outside Termix, a secret step or a step with no command`,
    );
  }
  if (runIn === "terminal" && step.stdin) {
    throw new InputError(
      'runIn "terminal" cannot have stdin: Send to terminal cannot give the command its standard input; use Run',
    );
  }
}

/**
 * An interactive step (1.4.6) gets a terminal when it is Run, so only a
 * step Termix runs on a host may be one. With a terminal, stdout and stderr
 * are one stream, so no check reads stderr; and the person types the input,
 * so the step has no stdin. Its output must show while it runs, so it
 * cannot capture a secret (that output is held until the end).
 */
function checkInteractiveShape(
  step: Parameters<typeof checkStepShape>[0],
): void {
  if (!step.interactive) return;
  if (
    step.owner === "agent" ||
    step.where ||
    step.generate ||
    step.ask ||
    step.decision ||
    step.vm ||
    step.command === null
  ) {
    throw new InputError(
      "interactive needs a command Termix runs on a host: leave it out for an agent step, a step run outside Termix, a secret step, a decision step, a VM step or a step with no command",
    );
  }
  if (step.runIn === "terminal") {
    throw new InputError(
      'interactive is for Run: a step with runIn "terminal" already runs in a terminal; leave one out',
    );
  }
  if (step.stdin) {
    throw new InputError(
      "interactive cannot have stdin: the person types the input; leave one out",
    );
  }
  if ((step.secretCaptures ?? []).length > 0) {
    throw new InputError(
      "interactive cannot have secretCaptures: their output is held until the end, so the person could not see a prompt",
    );
  }
  const stderr = (step.checks ?? []).find(
    (check) => "stream" in check && check.stream === "stderr",
  );
  if (stderr) {
    throw new InputError(
      'interactive steps have one output stream: a check cannot read stream "stderr"; use "stdout" or "any"',
    );
  }
}

/**
 * A Decision step (1.4.6): a person chooses from its options. It runs no
 * command, and only a person decides (D7, the owner's choice).
 */
function checkDecisionShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (step.owner === "agent") {
    throw new InputError(
      "a decision step is for a person: leave out owner, or use an agent step to find something out",
    );
  }
  const extra: Array<[boolean, string]> = [
    [step.command !== null, "command"],
    [step.hostId !== null, "hostId"],
    [Boolean(step.where), "where"],
    [Boolean(step.stdin), "stdin"],
    [step.captures.length > 0, "captures"],
    [(step.secretCaptures ?? []).length > 0, "secretCaptures"],
    [(step.checks ?? []).length > 0, "checks"],
    [Boolean(step.generate || step.ask), "generate or ask"],
    [Boolean(step.waitAfterPreviousSeconds || step.waitReason), "a wait timer"],
    // A choice is the author's own text, never a secret (BUG-010).
    [Boolean(step.hideOutputFromAgents), "hideOutputFromAgents"],
  ];
  const found = extra.find(([present]) => present);
  if (found) {
    throw new InputError(
      `a decision step cannot have ${found[1]}: the person only chooses an option`,
    );
  }
}

/**
 * A VM step (1.4.7): a person presses one button and HAW acts on the VM,
 * through its own fixed vmctl command. Termix runs no command for it, and
 * only a person acts (H1): an agent step cannot be one. Checks read the
 * VM's details and the summary line; a console has no output to check.
 */
function checkVmShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (step.owner === "agent") {
    throw new InputError(
      "a VM step is for a person: HAW acts only when a person presses its button; leave out owner",
    );
  }
  const extra: Array<[boolean, string]> = [
    [step.command !== null, "command"],
    [step.hostId !== null, "hostId (the VM host is vm.host)"],
    [Boolean(step.where), "where"],
    [Boolean(step.stdin), "stdin"],
    [step.captures.length > 0, "captures (use vm.value)"],
    [(step.secretCaptures ?? []).length > 0, "secretCaptures"],
    [Boolean(step.generate || step.ask), "generate or ask"],
    [Boolean(step.decision), "decision"],
    [Boolean(step.interactive), "interactive"],
    [step.timeoutMs != null, "timeoutMs (use vm.waitSeconds)"],
  ];
  const found = extra.find(([present]) => present);
  if (found) {
    throw new InputError(
      `a VM step cannot have ${found[1]}: HAW does the action, Termix runs no command`,
    );
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
  const checks = step.checks ?? [];
  if (checks.length > 0 && step.vm!.action === "console") {
    throw new InputError(
      "a console step has no output to check: the person marks it done",
    );
  }
  if (checks.some((check) => check.type === "exitCode")) {
    throw new InputError(
      "a VM step has no exit code: use contains, notContains, matches or notMatches checks on the VM's details",
    );
  }
  const problem = checksProblem(checks, []);
  if (problem) throw new InputError(problem);
}

/**
 * A settings step (1.4.15): the person's own browser writes the values to
 * a plugin's settings when they press Apply. Termix runs no command for
 * it, and only a person applies it, with their own permissions: an agent
 * step cannot be one. Its output is fixed lines, so it has no checks.
 */
function checkSettingsShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (step.owner === "agent") {
    throw new InputError(
      "a settings step is for a person: their own browser writes the settings when they press Apply; leave out owner",
    );
  }
  const extra: Array<[boolean, string]> = [
    [step.command !== null, "command"],
    [step.hostId !== null, "hostId"],
    [Boolean(step.where), "where"],
    [Boolean(step.stdin), "stdin"],
    [step.captures.length > 0, "captures"],
    [(step.secretCaptures ?? []).length > 0, "secretCaptures"],
    [(step.checks ?? []).length > 0, "checks"],
    [Boolean(step.generate || step.ask), "generate or ask"],
    [Boolean(step.decision), "decision"],
    [Boolean(step.vm), "vm"],
    [Boolean(step.sequence), "sequence"],
    [Boolean(step.interactive), "interactive"],
    [step.timeoutMs != null, "timeoutMs"],
    [
      (step.runIn ?? "either") !== "either" || Boolean(step.runInReason),
      "runIn",
    ],
    [Boolean(step.workdir), "workdir"],
  ];
  const found = extra.find(([present]) => present);
  if (found) {
    throw new InputError(
      `a settings step cannot have ${found[1]}: the person's browser writes the settings, Termix runs no command`,
    );
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
}

/**
 * A person step run outside Termix (1.4.0): a command, no host, and where.
 * Termix never runs it, so nothing that only a Run gives works: standard
 * input, secret captures and exit codes.
 */
function checkOutsideStepShape(
  step: Parameters<typeof checkStepShape>[0],
): void {
  if (step.command === null) {
    throw new InputError("where needs a command the person runs there");
  }
  if (step.hostId !== null) {
    throw new InputError(
      "a step with where runs outside Termix: leave out hostId",
    );
  }
  if (step.stdin) {
    throw new InputError(
      "a step run outside Termix cannot have stdin: Termix never runs it",
    );
  }
  if ((step.secretCaptures ?? []).length > 0) {
    throw new InputError(
      "a step run outside Termix cannot have secretCaptures: the pasted output is not kept as a secret",
    );
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
  const checks = step.checks ?? [];
  if (checks.some((check) => check.type === "exitCode")) {
    throw new InputError(
      "a step run outside Termix has no exit code: use contains, notContains, matches, notMatches or value checks on the pasted output",
    );
  }
  const problem = checksProblem(
    checks,
    step.captures.map((capture) => capture.name),
  );
  if (problem) throw new InputError(problem);
}

/**
 * A Make a secret or Ask for a secret step (1.4.2): a person's step that
 * runs no command. Only a person's click makes or saves its value.
 */
function checkSecretStepShape(
  step: Parameters<typeof checkStepShape>[0],
): void {
  if (step.generate && step.ask) {
    throw new InputError("a step has either generate or ask, not both");
  }
  const what = step.generate
    ? "a Make a secret step"
    : "an Ask for a secret step";
  if (step.owner === "agent") {
    throw new InputError(
      `${what} is for a person: an agent can never make, see or save a secret`,
    );
  }
  const extra: Array<[boolean, string]> = [
    [step.command !== null, "command"],
    [step.hostId !== null, "hostId"],
    [Boolean(step.where), "where"],
    [Boolean(step.stdin), "stdin"],
    [step.captures.length > 0, "captures"],
    [(step.secretCaptures ?? []).length > 0, "secretCaptures"],
    [(step.checks ?? []).length > 0, "checks"],
  ];
  const found = extra.find(([present]) => present);
  if (found) {
    throw new InputError(
      `${what} cannot have ${found[1]}: Termix runs no command for it`,
    );
  }
  if (step.waitReason && !step.waitAfterPreviousSeconds) {
    throw new InputError("waitReason needs waitAfterPreviousSeconds");
  }
}

function checkAgentStepShape(step: Parameters<typeof checkStepShape>[0]): void {
  if (step.captures.length > 0) {
    throw new InputError(
      "an agent step cannot have captures: Termix never runs it, so it has no output to capture from",
    );
  }
  if ((step.secretCaptures ?? []).length > 0) {
    throw new InputError(
      "an agent step cannot have secretCaptures: Termix never runs it",
    );
  }
  if (step.stdin) {
    throw new InputError(
      "an agent step cannot have stdin: Termix never runs it",
    );
  }
  if (step.waitAfterPreviousSeconds || step.waitReason) {
    throw new InputError(
      "an agent step cannot have a wait timer: the agent completes it when it is its turn",
    );
  }
  const checks = step.checks ?? [];
  if (checks.some((check) => check.type === "exitCode")) {
    throw new InputError(
      "an agent step has no exit code: use contains, notContains, matches or notMatches checks on its output",
    );
  }
  const problem = checksProblem(checks, []);
  if (problem) throw new InputError(problem);
}
