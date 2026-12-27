import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ListBadge,
  PluginIcon,
  cn,
} from "@termix-ssh/plugin-sdk/ui";
import { formatTime } from "../ui/format";
import { OutcomeButtons } from "../ui/ui";
import {
  hiddenKeysOf,
  isListEdit,
  maskKeys,
  pickKeys,
  redactedSet,
  SELF_PLUGIN,
  settingsRefusal,
  settingsRows,
  type CoreRead,
  type ListDiff,
  type SettingsRefusal,
  type SettingsRow,
} from "../../shared/settings";
import type { Translate } from "../../shared/step-kinds";
import type { Run, Step } from "../api-types";
import type { PromptNote } from "./core-settings";

/** A value as text: JSON, pretty-printed; "(not set)" when there is none. */
export function valueText(t: Translate, value: unknown): string {
  return value === undefined
    ? t("settingsStep.notSet")
    : JSON.stringify(value, null, 2);
}

/**
 * A row's value now as text. A secret field's value never comes to the
 * browser: core sends `{ set }`, shown as "set" or "not set"; so is a
 * custom field's when core sends it that way.
 */
export function nowText(t: Translate, row: SettingsRow): string {
  const set = redactedSet(row.now);
  if (row.type === "secret" || (row.type === "custom" && set !== null)) {
    return t(set ? "settingsStep.secretSet" : "settingsStep.secretNotSet");
  }
  return valueText(t, row.now);
}

/** A row's value asked as text: never a secret field's. */
export function askedText(t: Translate, row: SettingsRow): string {
  return row.type === "secret"
    ? t("settingsStep.secretAsked")
    : valueText(t, row.asked);
}

/** Why the card cannot apply, in words. */
export function refusalText(
  t: Translate,
  refusal: SettingsRefusal,
  step: Step,
): string {
  const spec = step.settings!;
  return t(`settingsStep.refused.${refusal.code}`, {
    plugin: spec.plugin,
    scope: spec.scope,
    key: "key" in refusal ? refusal.key : "",
    type: "type" in refusal ? refusal.type : "",
    status: "status" in refusal ? refusal.status : "",
  });
}

/** A list item in one line: a string as itself, anything else as JSON. */
export function itemText(item: unknown): string {
  return typeof item === "string" ? item : JSON.stringify(item);
}

/**
 * A list change (1.4.29): one line "+ item" per added item and "- item"
 * per removed item, then how many other items do not change. It takes
 * `t`, as the confirm before Apply shows it outside the plugin's tree.
 */
export function ListDiffLines({ t, diff }: { t: Translate; diff: ListDiff }) {
  const empty = !diff.added.length && !diff.removed.length;
  return (
    <div className="flex flex-col font-mono text-xs" data-settings-diff>
      {diff.added.map((item, index) => (
        <span
          key={`a${index}`}
          className="break-all text-emerald-600 dark:text-emerald-400"
          data-settings-added
        >
          + {itemText(item)}
        </span>
      ))}
      {diff.removed.map((item, index) => (
        <span
          key={`r${index}`}
          className="break-all text-destructive"
          data-settings-removed
        >
          - {itemText(item)}
        </span>
      ))}
      {empty && (
        <span className="font-sans text-muted-foreground" data-settings-order>
          {t("settingsStep.diff.order")}
        </span>
      )}
      {diff.kept !== null && diff.kept > 0 && (
        <span className="font-sans text-muted-foreground" data-settings-kept>
          {t("settingsStep.diff.kept", { count: diff.kept })}
        </span>
      )}
    </div>
  );
}

/** One value in a row: full length, as text, never as HTML. */
function Value({ text, muted = false }: { text: string; muted?: boolean }) {
  return (
    <pre
      className={cn(
        "m-0 font-mono text-xs whitespace-pre-wrap break-all",
        muted && "text-muted-foreground",
      )}
    >
      {text}
    </pre>
  );
}

/**
 * The rows of a settings step: each key with its field type, the value now
 * and the value asked, or "same". `rows` without a read (by hand) show the
 * value asked only. A list change (1.4.29) shows only the items added and
 * removed, with "Show all" for the whole lists.
 */
export function SettingsRows({
  rows,
  withNow,
}: {
  rows: SettingsRow[];
  withNow: boolean;
}) {
  const { t } = useTranslation();
  /** The keys whose whole lists the person opened. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <ul className="flex flex-col gap-1" data-settings-rows>
      {rows.map((row) => (
        <li
          key={row.key}
          className="border border-border bg-muted/20 p-2"
          data-settings-row={row.key}
          data-same={row.same || undefined}
        >
          <p className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold">{row.key}</span>
            {row.type && (
              <span className="text-muted-foreground" data-settings-type>
                {row.type}
              </span>
            )}
            {row.diff && (
              <ListBadge tone="muted" data-settings-list-edit>
                {t(
                  isListEdit(row.asked)
                    ? "settingsStep.diff.edit"
                    : "settingsStep.diff.replace",
                )}
              </ListBadge>
            )}
            {row.same && (
              <ListBadge tone="muted">{t("settingsStep.same")}</ListBadge>
            )}
            {row.diff && row.read && !row.same && (
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={open.has(row.key)}
                onClick={() => toggle(row.key)}
                data-settings-show-all
              >
                {t(
                  open.has(row.key)
                    ? "settingsStep.diff.hide"
                    : "settingsStep.diff.showAll",
                )}
              </Button>
            )}
          </p>
          {row.diff && !row.same && (
            <div className="mt-1">
              <ListDiffLines t={t} diff={row.diff} />
            </div>
          )}
          {row.diff &&
          !(withNow && open.has(row.key) && !row.same) ? null : withNow &&
            !row.same ? (
            <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs">
              <span className="text-muted-foreground">
                {t("settingsStep.now")}
              </span>
              <span data-settings-now>
                <Value
                  text={nowText(t, row)}
                  muted={row.now === undefined || row.type === "secret"}
                />
              </span>
              <span className="text-muted-foreground">
                {t("settingsStep.asked")}
              </span>
              <span data-settings-asked>
                <Value
                  text={
                    row.diff && row.next !== undefined
                      ? valueText(t, row.next)
                      : askedText(t, row)
                  }
                  muted={row.type === "secret"}
                />
              </span>
            </div>
          ) : (
            <div className="mt-1 text-xs" data-settings-asked>
              <Value text={askedText(t, row)} muted={row.type === "secret"} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The body of a settings step (1.4.15): the plugin and the scope, a
 * banner when it changes Runbooks itself, one row per key with the value
 * now (read from core with the person's session) and the value asked,
 * and Apply. Apply is off, with the reason, when core says the step
 * cannot apply (the plugin is not installed, the person's role cannot
 * change it, a key it does not declare, a field that may hold a secret).
 * When the page cannot reach core here, the person sets the values by
 * hand in Termix's own screen and presses "I set them". Another plugin's
 * settings from a frame, on a core with app.requestSettingsChange (1.4.23):
 * the card shows the values asked, and Apply opens Termix's own prompt,
 * which shows the values now. A run whose browser did not report back
 * asks how it went.
 */
export function SettingsStepBody({
  step,
  runbookOpen,
  busy,
  lastRunEnd = null,
  onRead,
  onApply,
  onPrompt,
  onByHand,
  onEnd,
  onFailed,
  onOpenPlugins,
}: {
  step: Step;
  runbookOpen: boolean;
  busy: boolean;
  /** When the newest run of any step of the runbook ended. */
  lastRunEnd?: string | null;
  onRead: (step: Step) => Promise<CoreRead>;
  onApply: (step: Step, read: CoreRead) => void;
  onPrompt: (step: Step, read: CoreRead) => Promise<PromptNote | null>;
  onByHand: (step: Step) => void;
  onEnd: (
    step: Step,
    run: Run,
    outcome: "done" | "failed",
    after: Record<string, unknown> | null,
  ) => void;
  onFailed: (step: Step) => void;
  onOpenPlugins: () => void;
}) {
  const { t } = useTranslation();
  const spec = step.settings!;
  const asked = step.resolvedSettings ?? spec.values;
  const [read, setRead] = useState<CoreRead | null>(null);
  /** The page cannot reach core here: the person sets them by hand. */
  const [byHand, setByHand] = useState(false);
  const [reading, setReading] = useState(false);
  /** What Termix's prompt answered when no run records it. */
  const [note, setNote] = useState<PromptNote | null>(null);
  const latest = step.runs[0];
  const unreported =
    latest?.mode === "settings" && latest.status === "awaiting-output"
      ? latest
      : null;
  // Read again once a run of this step ends or opens.
  const runKey = latest ? `${latest.id}:${latest.status}` : "";
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The latest step and reader, without reading again on every render:
  // the plugin and the scope decide what is read.
  const latestStep = useRef(step);
  latestStep.current = step;
  const reader = useRef(onRead);
  reader.current = onRead;

  const load = useCallback(async () => {
    setReading(true);
    try {
      const found = await reader.current(latestStep.current);
      if (!mounted.current) return;
      setRead(found);
      setByHand(false);
    } catch {
      // The page cannot reach core with the person's session here (no
      // answer, a frame, not core's JSON): they set the values by hand.
      if (mounted.current) setByHand(true);
    } finally {
      if (mounted.current) setReading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, runKey, lastRunEnd, spec.plugin, spec.scope]);

  const name = read?.plugin?.name ?? spec.plugin;
  const refusal = read ? settingsRefusal(asked, read) : null;
  const rows = settingsRows(asked, byHand ? null : read);
  // Apply again after a run asks first, as a VM step's button does; the
  // card's parent passes runbookOpen false for a replaced step.
  const open = runbookOpen && !unreported && !byHand;
  const blocked =
    busy ||
    reading ||
    !read ||
    Boolean(refusal) ||
    Boolean(step.settingsProblem) ||
    step.missing.length > 0 ||
    step.settingsHash === null;
  const failedRun =
    latest?.mode === "settings" && latest.status === "failed" ? latest : null;
  const viaPrompt = Boolean(read?.viaPrompt) && !byHand;

  const press = () => {
    if (!read) return;
    if (!read.viaPrompt) {
      onApply(step, read);
      return;
    }
    setNote(null);
    // From the click: core takes the request only right after one.
    void onPrompt(step, read).then((answer) => {
      if (mounted.current) setNote(answer);
    });
  };

  return (
    <div
      className="mt-2 flex flex-col gap-2 text-sm"
      data-settings={spec.plugin}
      data-settings-scope={spec.scope}
    >
      <p className="flex flex-wrap items-center gap-2" data-settings-target>
        <PluginIcon
          name="SlidersHorizontal"
          className="size-4 shrink-0"
          aria-hidden="true"
        />
        <span className="font-semibold" data-settings-name>
          {t("settingsStep.of", { name })}
        </span>
        <span className="font-mono text-xs text-muted-foreground">
          {spec.plugin}
        </span>
        <ListBadge tone="muted">
          {t(`settingsStep.scope.${spec.scope}`)}
        </ListBadge>
        {reading && (
          <span className="text-xs text-muted-foreground" data-settings-reading>
            {t("settingsStep.reading")}
          </span>
        )}
        {!byHand && (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            disabled={reading}
            onClick={() => void load()}
            data-settings-read
          >
            <PluginIcon
              name="RefreshCw"
              className={cn("size-3.5 shrink-0", reading && "animate-spin")}
              aria-hidden="true"
            />
            {t("settingsStep.readAgain")}
          </Button>
        )}
      </p>

      {spec.plugin === SELF_PLUGIN && (
        <Alert className="py-2" data-settings-self>
          <PluginIcon name="TriangleAlert" aria-hidden="true" />
          <AlertTitle>{t("settingsStep.self")}</AlertTitle>
        </Alert>
      )}

      <p
        className="text-xs text-muted-foreground"
        data-settings-as-you
        data-settings-via-prompt={viaPrompt || undefined}
      >
        {t(viaPrompt ? "settingsStep.prompt.asYou" : "settingsStep.asYou")}
      </p>

      {byHand ? (
        <div className="flex flex-col gap-2" data-settings-by-hand>
          <Alert className="py-2">
            <PluginIcon name="Hand" aria-hidden="true" />
            <AlertTitle>{t("settingsStep.byHand.title")}</AlertTitle>
            <AlertDescription className="text-xs">
              {t("settingsStep.byHand.why")}{" "}
              <span className="font-medium" data-settings-where>
                {t("settingsStep.byHand.where", { name })}
              </span>
            </AlertDescription>
          </Alert>
          <SettingsRows rows={rows} withNow={false} />
          {/* Done: nothing is left to set, as other steps' buttons go. */}
          {runbookOpen && !unreported && step.status !== "done" && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={onOpenPlugins}
                data-settings-open-plugins
              >
                {t("settingsStep.byHand.open")}
              </Button>
              <Button
                size="sm"
                disabled={
                  busy ||
                  Boolean(step.settingsProblem) ||
                  step.settingsHash === null
                }
                onClick={() => onByHand(step)}
                data-settings-set-by-hand
              >
                {t("settingsStep.byHand.done")}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <SettingsRows rows={rows} withNow={Boolean(read?.values)} />
      )}

      {step.settingsProblem && (
        <p className="text-xs text-destructive" data-settings-problem>
          {step.settingsProblem}
        </p>
      )}

      {refusal && !byHand && (
        <Alert
          variant="destructive"
          className="py-2"
          data-settings-refused={refusal.code}
        >
          <PluginIcon name="TriangleAlert" aria-hidden="true" />
          <AlertTitle data-settings-refusal>
            {refusalText(t, refusal, step)}
          </AlertTitle>
          {runbookOpen && step.status === "pending" && (
            <AlertDescription className="flex flex-col items-start gap-2 text-xs">
              <span>{t("settingsStep.refusedHint")}</span>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => onFailed(step)}
                data-settings-mark-failed
              >
                {t("run.markFailed")}
              </Button>
            </AlertDescription>
          )}
        </Alert>
      )}

      {/* The run's own details say the failure; here, each refused key. */}
      {failedRun?.settings?.errors && !unreported && (
        <div className="text-xs" data-settings-failed>
          {Object.entries(failedRun.settings.errors).map(([key, message]) => (
            <p key={key} data-settings-error={key}>
              <span className="font-mono">{key}</span>: {message}
            </p>
          ))}
        </div>
      )}

      {unreported && (
        <div className="flex flex-col gap-2 text-xs" data-settings-unreported>
          <p className="font-medium">{t("settingsStep.unreported.title")}</p>
          <p className="text-muted-foreground">
            {t("settingsStep.unreported.hint", {
              user: unreported.userId,
              time: formatTime(unreported.startedAt),
            })}
          </p>
          {runbookOpen && (
            <div className="flex flex-wrap gap-2">
              <OutcomeButtons
                attr="data-settings-end"
                disabled={busy || reading}
                onOutcome={(outcome) =>
                  onEnd(
                    step,
                    unreported,
                    outcome,
                    read?.values
                      ? maskKeys(
                          pickKeys(read.values, Object.keys(asked)),
                          hiddenKeysOf(asked, read),
                        )
                      : null,
                  )
                }
              />
            </div>
          )}
        </div>
      )}

      {note && !busy && (
        <Alert
          variant={note.kind === "error" ? "destructive" : "default"}
          className="py-2"
          data-settings-note={note.kind}
        >
          <PluginIcon
            name={
              note.kind === "cancelled"
                ? "Ban"
                : note.kind === "again"
                  ? "MousePointerClick"
                  : "TriangleAlert"
            }
            aria-hidden="true"
          />
          <AlertTitle>
            {t(`settingsStep.prompt.${note.kind}`, {
              error: note.kind === "error" ? note.message : "",
            })}
          </AlertTitle>
        </Alert>
      )}

      {open && (
        <div>
          <Button
            size="sm"
            disabled={blocked}
            onClick={press}
            data-settings-apply
          >
            {t("settingsStep.apply")}
          </Button>
        </div>
      )}
    </div>
  );
}
