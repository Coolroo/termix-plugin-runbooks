/**
 * Kinds of step (1.4.1): who does a step and how, read from the fields a
 * step already has. Each kind has an icon, a label, a short name and a
 * default color for light and dark themes; the UI draws every kind the same
 * way from these, so a kind is one entry in the registry below and nothing
 * else. Marks (Secret, Wait) are chips on top of any kind, registered the
 * same way.
 *
 * Adding a kind: add one StepKind to BUILT_IN_KINDS (or call
 * registerStepKind), with its translation keys in locales/en.json. The step
 * cards, the list, the color settings and the GET /colors answer all read
 * the registry.
 *
 * Shared by the server and the UI. No React here.
 */

import { isAgentStep, isOutsideStep } from "./steps.js";
import { isRecoveryStep } from "./recovery.js";

/** Translates a key, as i18next's `t`. */
export type Translate = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** The fields of a step a kind or a mark may read. */
export interface KindStep {
  title: string;
  owner?: "person" | "agent" | null;
  command: string | null;
  hostId: number | null;
  hostName?: string | null;
  where?: string | null;
  secretCaptures?: unknown[] | null;
  /** The server's StdinSource, or the UI's StdinView with its source. */
  stdin?: { from?: string; source?: { from?: string } } | null;
  waitAfterPreviousSeconds?: number | null;
  wait?: unknown;
  /** 1.4.2: a Make a secret step's field; null on any other step. */
  generate?: unknown;
  /** 1.4.2: an Ask for a secret step's field; null on any other step. */
  ask?: unknown;
  /** 1.4.6: either, terminal or run. */
  runIn?: string | null;
  /** 1.4.6: a Decision step's options; null on any other step. */
  decision?: unknown;
  /** 1.4.6: Run opens a terminal (pty) for the command. */
  interactive?: boolean;
  /** 1.4.7: a VM step's action through HAW; null on any other step. */
  vm?: { action?: string; name?: string } | null;
  /** 1.4.7: the VM host's name. */
  vmHostName?: string | null;
  /** 1.4.10: a sequence step's items; it runs on its host like a command. */
  sequence?: unknown[] | null;
  /** 1.4.15: a settings step's plugin and scope; null on any other step. */
  settings?: { plugin?: string; scope?: string } | null;
  /** 1.4.24: a recovery step's reason; null on any other step. */
  recovery?: { reason?: string } | null;
}

/** What a kind may know about the runbook around a step. */
export interface KindRunbook {
  /** The step is the runbook's last one. */
  last: boolean;
  /** Who the runbook belongs to, as the person sees it. */
  agentLabel?: string;
}

export interface StepKind {
  /** Stable id: the settings and the API key colors by it. */
  id: string;
  /** What the step's chip says, such as "Run on web-1". */
  label: (t: Translate, step: KindStep, runbook: KindRunbook) => string;
  /** The kind's short name for the list and the settings: a locale key. */
  nameKey: string;
  /** A Lucide icon name. */
  icon: string;
  /**
   * CSS colors for light and dark themes. Prefer Termix tokens
   * (var(--warning)); a color of the plugin's own keeps at least 4.5:1 on
   * Termix's light and dark cards (tests check every hex default).
   */
  defaultColor: { light: string; dark: string };
  matches: (step: KindStep, runbook: KindRunbook) => boolean;
  /** Higher wins when more than one kind matches. */
  priority: number;
}

export interface StepMark {
  id: string;
  icon: string;
  /** A locale key. */
  labelKey: string;
  matches: (step: KindStep, runbook: KindRunbook) => boolean;
}

/** Termix's success green (Tailwind green-500, as its ListBadge uses). */
const SUCCESS = "oklch(72.3% 0.219 149.579)";

/** The kind a step gets when no other kind matches. */
export const FALLBACK_KIND = "app";

/**
 * The Finish step's kind: Done on it closes the runbook (1.4.16). The
 * page's built-in Finish card (1.4.17) has it too.
 */
export const FINISH_KIND = "finish";

/** A recovery step's kind (1.4.24): a way back, never the next step. */
export const RECOVERY_KIND = "recovery";

export const BUILT_IN_KINDS: StepKind[] = [
  {
    // 1.4.24: a way back, over whatever else the step is: it is never
    // next, and the person arms it before it runs.
    id: RECOVERY_KIND,
    nameKey: "kind.name.recovery",
    icon: "Siren",
    label: (t) => t("kind.recovery"),
    // The plugin's own red, as the box's stripes.
    defaultColor: { light: "#b91c1c", dark: "#f87171" },
    matches: isRecoveryStep,
    priority: 60,
  },
  {
    id: "lead",
    nameKey: "kind.name.lead",
    icon: "Bot",
    label: (t, _step, runbook) =>
      t("kind.lead", { label: runbook.agentLabel || t("kind.agent") }),
    // The plugin's own blue.
    defaultColor: { light: "#1d4ed8", dark: "#60a5fa" },
    matches: isAgentStep,
    priority: 50,
  },
  {
    // 1.4.6: the person chooses one of the author's options.
    id: "decision",
    nameKey: "kind.name.decision",
    icon: "Split",
    label: (t) => t("kind.decision"),
    // The plugin's own amber.
    defaultColor: { light: "#b45309", dark: "#fbbf24" },
    matches: (step) => Boolean(step.decision),
    priority: 46,
  },
  {
    // 1.4.15: the person's browser writes a plugin's settings at Apply.
    id: "settings",
    nameKey: "kind.name.settings",
    icon: "SlidersHorizontal",
    label: (t, step) =>
      t("kind.settings", { plugin: step.settings?.plugin ?? "" }),
    // The plugin's own sky blue.
    defaultColor: { light: "#0369a1", dark: "#38bdf8" },
    matches: (step) => Boolean(step.settings),
    priority: 48,
  },
  {
    // 1.4.7: a person presses one button and HAW acts on a VM.
    id: "vm",
    nameKey: "kind.name.vm",
    icon: "Server",
    label: (t, step) =>
      t("kind.vm", {
        name: step.vm?.name ?? "",
        host: step.vmHostName ?? "",
      }),
    // The plugin's own indigo.
    defaultColor: { light: "#4338ca", dark: "#a5b4fc" },
    matches: (step) => Boolean(step.vm),
    priority: 47,
  },
  {
    // 1.4.2: the server makes a new random value when the person clicks.
    id: "make-secret",
    nameKey: "kind.name.makeSecret",
    icon: "Dices",
    label: (t) => t("kind.makeSecret"),
    // The plugin's own fuchsia.
    defaultColor: { light: "#a21caf", dark: "#e879f9" },
    matches: (step) => Boolean(step.generate),
    priority: 45,
  },
  {
    // 1.4.2: the person types or pastes a value once.
    id: "ask-secret",
    nameKey: "kind.name.askSecret",
    icon: "ClipboardPaste",
    label: (t) => t("kind.askSecret"),
    // The plugin's own teal.
    defaultColor: { light: "#0f766e", dark: "#2dd4bf" },
    matches: (step) => Boolean(step.ask),
    priority: 44,
  },
  {
    id: "run",
    nameKey: "kind.name.run",
    icon: "Play",
    // 1.4.6: a terminal-only step says so, as its one button does.
    label: (t, step) =>
      t(step.runIn === "terminal" ? "kind.terminal" : "kind.run", {
        host:
          step.hostName ??
          (step.hostId === null
            ? "?"
            : t("step.unknownHost", { id: step.hostId })),
      }),
    // Mixed with the text color on light themes for 4.5:1.
    defaultColor: {
      light: `color-mix(in oklab, ${SUCCESS} 60%, var(--foreground))`,
      dark: SUCCESS,
    },
    matches: (step) =>
      (step.command !== null || Boolean(step.sequence)) && step.hostId !== null,
    priority: 40,
  },
  {
    id: "outside",
    nameKey: "kind.name.outside",
    icon: "ExternalLink",
    label: (t) => t("kind.outside"),
    defaultColor: {
      light: "color-mix(in oklab, var(--warning) 55%, var(--foreground))",
      dark: "var(--warning)",
    },
    matches: isOutsideStep,
    priority: 30,
  },
  {
    id: FINISH_KIND,
    nameKey: "kind.name.finish",
    icon: "Flag",
    label: (t) => t("kind.finish"),
    defaultColor: {
      light: "var(--muted-foreground)",
      dark: "var(--muted-foreground)",
    },
    // The last step, with no command, that tells the person to finish.
    matches: (step, runbook) =>
      runbook.last &&
      step.command === null &&
      !step.sequence &&
      /^\s*finish\b/i.test(step.title),
    priority: 20,
  },
  {
    id: FALLBACK_KIND,
    nameKey: "kind.name.app",
    icon: "MousePointerClick",
    label: (t) => t("kind.app"),
    // The plugin's own violet.
    defaultColor: { light: "#6d28d9", dark: "#a78bfa" },
    matches: (step) => step.command === null && !step.sequence,
    priority: 0,
  },
];

export const BUILT_IN_MARKS: StepMark[] = [
  {
    id: "secret",
    icon: "Lock",
    labelKey: "kind.mark.secret",
    matches: (step) =>
      (step.secretCaptures?.length ?? 0) > 0 ||
      step.stdin?.from === "secret" ||
      step.stdin?.source?.from === "secret",
  },
  {
    id: "wait",
    icon: "Clock",
    labelKey: "kind.mark.wait",
    matches: (step) =>
      (step.waitAfterPreviousSeconds ?? 0) > 0 || Boolean(step.wait),
  },
  {
    // 1.4.6: Run opens a terminal, for prompts such as sudo's.
    id: "interactive",
    icon: "Keyboard",
    labelKey: "kind.mark.interactive",
    matches: (step) => Boolean(step.interactive),
  },
];

/** A kind id: what the settings key a color by. */
const KIND_ID = /^[a-z][a-z0-9-]{0,31}$/;

const kinds = new Map<string, StepKind>();
const marks = new Map<string, StepMark>();

/** Adds a kind, or replaces the kind with that id. Returns a remover. */
export function registerStepKind(kind: StepKind): () => void {
  if (!KIND_ID.test(kind.id)) throw new Error(`bad step kind id ${kind.id}`);
  kinds.set(kind.id, kind);
  return () => {
    if (kinds.get(kind.id) === kind) kinds.delete(kind.id);
  };
}

/** Adds a mark, or replaces the mark with that id. Returns a remover. */
export function registerStepMark(mark: StepMark): () => void {
  marks.set(mark.id, mark);
  return () => {
    if (marks.get(mark.id) === mark) marks.delete(mark.id);
  };
}

for (const kind of BUILT_IN_KINDS) registerStepKind(kind);
for (const mark of BUILT_IN_MARKS) registerStepMark(mark);

/** Every kind, highest priority first. */
export function stepKinds(): StepKind[] {
  return [...kinds.values()].sort((a, b) => b.priority - a.priority);
}

export function stepMarks(): StepMark[] {
  return [...marks.values()];
}

export function getStepKind(id: string): StepKind | undefined {
  return kinds.get(id);
}

/** The highest-priority kind that matches, else the fallback kind. */
export function kindOf(step: KindStep, runbook: KindRunbook): StepKind {
  return (
    stepKinds().find((kind) => kind.matches(step, runbook)) ??
    kinds.get(FALLBACK_KIND) ??
    BUILT_IN_KINDS[BUILT_IN_KINDS.length - 1]
  );
}

/** The marks that apply to a step. */
export function marksOf(step: KindStep, runbook: KindRunbook): StepMark[] {
  return stepMarks().filter((mark) => mark.matches(step, runbook));
}

/**
 * The kind of a runbook's next step: the first pending one, as the UI marks
 * it Next. Null when no step is pending. A recovery step is never next
 * (1.4.24).
 */
export function nextKind(
  steps: Array<KindStep & { status: string }>,
): string | null {
  const index = steps.findIndex(
    (step) => step.status === "pending" && !isRecoveryStep(step),
  );
  if (index === -1) return null;
  return kindOf(steps[index], { last: index === steps.length - 1 }).id;
}

/**
 * Whether step `index` of `steps` is the runbook's Finish step: its kind is
 * finish, as the card shows it. Done on it closes the runbook (1.4.16).
 * Shared by the server and the page, so both read one rule.
 */
export function isFinishStep(
  steps: readonly KindStep[],
  index: number,
): boolean {
  if (index < 0 || index >= steps.length) return false;
  return (
    kindOf(steps[index], { last: index === steps.length - 1 }).id ===
    FINISH_KIND
  );
}

/**
 * Whether the page ends the runbook with its built-in Finish card (1.4.17):
 * every runbook with steps does, unless its last step is a Finish step of
 * its own. The card is not a step: the server never stores or counts it.
 */
export function endsWithFinishCard(steps: readonly KindStep[]): boolean {
  return steps.length > 0 && !isFinishStep(steps, steps.length - 1);
}

// --- Colors ---------------------------------------------------------------

/**
 * The setting that holds the step colors, in the admin and the user scope:
 * an object { [kind id]: "#rrggbb" }. A person's colors win over the
 * admin's; a kind with neither keeps its default.
 */
export const COLORS_SETTING = "stepColors";

/** #rgb or #rrggbb, and nothing else: the value goes into a style. */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const MAX_COLORS = 50;

/** What is wrong with one color, or null. Empty means the default. */
export function colorProblem(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string" && HEX_COLOR.test(value)) return null;
  return "Enter a color as #rgb or #rrggbb, or leave it empty for the default";
}

/** A valid hex color, lower case, or null. */
export function cleanColor(value: unknown): string | null {
  return typeof value === "string" && HEX_COLOR.test(value)
    ? value.toLowerCase()
    : null;
}

/** Colors by kind id; a kind that is not there keeps its default. */
export type KindColors = Record<string, string>;

/**
 * Only valid colors of registered kinds, whatever the input holds: a stored
 * setting, an API answer.
 */
export function cleanColors(input: unknown): KindColors {
  const out: KindColors = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [id, value] of Object.entries(input as Record<string, unknown>)) {
    const color = cleanColor(value);
    if (color && kinds.has(id)) out[id] = color;
  }
  return out;
}

/** What is wrong with a stepColors value, or null. */
export function colorsProblem(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    return "Step colors must be an object of kind ids and colors";
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_COLORS) {
    return `At most ${MAX_COLORS} step colors`;
  }
  for (const [id, color] of entries) {
    if (!KIND_ID.test(id)) return `"${id.slice(0, 40)}" is not a step kind`;
    const problem = colorProblem(color);
    if (problem) return `${id}: ${problem}`;
  }
  return null;
}

/** Field errors for a save of the color settings, in either scope. */
export function validateColors(
  values: Record<string, unknown>,
): Record<string, string> {
  if (!(COLORS_SETTING in values)) return {};
  const problem = colorsProblem(values[COLORS_SETTING]);
  return problem ? { [COLORS_SETTING]: problem } : {};
}

/** The colors a person sees: theirs over the admin's, both cleaned. */
export function effectiveColors(admin: unknown, user: unknown): KindColors {
  return { ...cleanColors(admin), ...cleanColors(user) };
}
