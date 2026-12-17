/**
 * One runbook: its title and status, values, the step cards with every
 * step action, the rail and the bar. Its data and requests come from
 * useRunbook, the step actions from useStepActions.
 */

import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  usePluginApi,
  useShell,
  useTranslation,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { Button, EmptyState } from "@termix-ssh/plugin-sdk/ui";
import { stepLabel, stepRef } from "../../shared/steps";
import { Markdown } from "../ui/Markdown";
import { StepCard } from "../steps/StepCard";
import { FinishCard } from "../steps/FinishCard";
import { buttonForKey, pressedKey } from "../nav/bar-items";
import { StepRail, useNavSteps, useStepNav } from "../nav/StepNav";
import { NextStepBar, useBarContext } from "../nav/NextStepBar";
import {
  EarlyStartPrompt,
  FinishPrompt,
  SendToAgentPrompt,
  usePromptRequest,
} from "./prompts";
import { MoveFolderPrompt, type MoveRequest } from "./folder-prompts";
import { FolderIcon } from "./folder-icons";
import { uniqueFolders } from "../../shared/folders";
import { useRunbook } from "./use-runbook";
import { useStepActions } from "./use-step-actions";
import {
  LoadError,
  RunbookStatusBadge,
  runbookMeta,
  SectionLabel,
} from "../ui/ui";
import type { Runbook } from "../api-types";

export function RunbookDetail({
  app,
  id,
  isVisible,
  onMissing,
}: {
  app: TermixApp;
  id: number;
  isVisible: boolean;
  /** The runbook does not exist or this person may not see it. */
  onMissing: () => void;
}) {
  const { t } = useTranslation();
  // Made once here and shared by every action: one busy flag, one load.
  const kit = useRunbook(id, isVisible, onMissing);
  const { runbook, failed, busy, postRunbook } = kit;

  // The shell, kept in a ref: a send outlives the render that started it.
  const shell = useShell();
  const shellRef = useRef(shell);
  shellRef.current = shell;

  const { actions, early, sending, finishing, finishRunbook } = useStepActions(
    app,
    kit,
    shellRef,
  );

  const setStatus = (status: Runbook["status"]) =>
    postRunbook(`/runbooks/${id}/status`, { status });

  // Move to folder (1.4.10), on any status: the folders come with it.
  const api = usePluginApi();
  const [moving, askMove] = usePromptRequest<
    Omit<MoveRequest, "resolve">,
    { folder: string | null } | null
  >();
  const moveToFolder = async () => {
    if (!runbook) return;
    let folders: string[] = [];
    try {
      const { data } = await api.get<unknown>("/folders");
      if (Array.isArray(data)) {
        folders = uniqueFolders(
          data.filter((name): name is string => typeof name === "string"),
        );
      }
    } catch {
      // Only a new name, then; the move itself still works.
    }
    const answer = await askMove({
      title: runbook.title,
      folder: runbook.folder,
      folders,
    });
    if (answer) postRunbook(`/runbooks/${id}/folder`, answer);
  };

  // The values the server fills commands with fill the steps' text too.
  const effective = runbook?.effectiveValues;
  const values = useMemo(
    () =>
      Object.fromEntries(
        (effective ?? []).map((entry) => [entry.name, entry.value]),
      ),
    [effective],
  );

  // When the newest run of any step ended: a VM step's card reads its VM
  // again then, as an earlier step may have made or changed it (BUG-017).
  const lastRunEnd = useMemo(() => newestRunEnd(runbook), [runbook]);

  // "Hide not needed" (1.4.6, D2), remembered in this browser.
  const [hideNotNeeded, setHideNotNeeded] = useState(readHideNotNeeded);
  const toggleHideNotNeeded = (hide: boolean) => {
    setHideNotNeeded(hide);
    writeHideNotNeeded(hide);
  };
  // Each step's kind, color and state, once for the cards, rail and bar.
  const navSteps = useNavSteps(runbook, hideNotNeeded);
  // The rail and the bar follow the steps on screen (1.4.4).
  const scroller = useRef<HTMLDivElement>(null);
  const nav = useStepNav(
    scroller,
    navSteps.steps.map((item) => item.step),
  );
  const bar = useBarContext(
    runbook,
    navSteps,
    nav.view,
    nav.wide,
    nav.goTo,
    nav.toTop,
  );
  // A key of a button on the bar presses it (N: Go to step).
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!bar) return;
    const button = buttonForKey(bar, pressedKey(event));
    if (!button) return;
    event.preventDefault();
    button.onClick(bar);
  };

  if (failed && !runbook) return <LoadError />;
  if (!runbook) return null;
  const open = runbook.status === "open";
  const hasSteps = runbook.steps.length > 0;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={onKeyDown}
      data-runbook-view
    >
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scroller}
          className="thin-scrollbar min-w-0 flex-1 overflow-y-auto"
          data-runbook-scroll
        >
          <div className="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{runbook.title}</h2>
              <RunbookStatusBadge status={runbook.status} />
              <span className="text-xs text-muted-foreground">
                {runbookMeta(t, runbook)}
              </span>
              <span
                className="flex items-center gap-1 text-xs text-muted-foreground"
                data-runbook-folder
              >
                <FolderIcon className="size-3 shrink-0" />
                {runbook.folder ?? t("folder.none")}
              </span>
              {(runbook.progress.notNeeded ?? 0) > 0 && (
                <label
                  className="flex items-center gap-1 text-xs text-muted-foreground"
                  data-hide-not-needed
                >
                  <input
                    type="checkbox"
                    checked={hideNotNeeded}
                    onChange={(event) =>
                      toggleHideNotNeeded(event.target.checked)
                    }
                  />
                  {t("notNeeded.hide")}
                </label>
              )}
              <span className="ml-auto flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  data-runbook-move
                  disabled={busy}
                  onClick={() => void moveToFolder()}
                >
                  {t("folder.moveTo")}
                </Button>
                {open ? (
                  <>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setStatus("done")}
                    >
                      {t("runbook.markDone")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setStatus("abandoned")}
                    >
                      {t("runbook.abandon")}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setStatus("open")}
                  >
                    {t("runbook.reopen")}
                  </Button>
                )}
              </span>
            </div>

            {runbook.owner && (
              <p
                className="-mt-2 text-xs text-muted-foreground"
                data-runbook-owner
              >
                {runbook.owner.task
                  ? t("runbook.agentTask", {
                      label: runbook.agentLabel,
                      task: runbook.owner.task,
                    })
                  : t("runbook.agent", {
                      label: runbook.agentLabel,
                    })}
              </p>
            )}

            {early && <EarlyStartPrompt request={early} />}
            {sending && <SendToAgentPrompt request={sending} />}
            {finishing && <FinishPrompt request={finishing} />}
            {moving && <MoveFolderPrompt request={moving} />}

            <Markdown source={runbook.summary} copyCode />

            {runbook.effectiveValues.length > 0 && (
              <div>
                <SectionLabel>{t("values.title")}</SectionLabel>
                <table className="mt-1 w-full border-collapse text-xs">
                  <tbody>
                    {runbook.effectiveValues.map((value) => (
                      <tr key={value.name} className="border-t border-border">
                        <td className="py-1 pr-2 font-mono">{value.name}</td>
                        <td className="py-1 pr-2 font-mono break-all">
                          {value.value}
                        </td>
                        <td className="py-1 text-muted-foreground">
                          {value.source === "author"
                            ? t("values.author")
                            : t("values.captured", {
                                position: (() => {
                                  const from = runbook.steps.find(
                                    (s) => s.id === value.stepId,
                                  );
                                  return from ? stepLabel(from) : "?";
                                })(),
                              })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {runbook.steps.length === 0 && (
              <EmptyState title={t("runbook.noSteps")} />
            )}
            <div className="flex flex-col gap-3">
              {navSteps.steps.map((item) =>
                item.builtIn ? (
                  <FinishCard
                    key={item.step.id}
                    nav={item}
                    isNext={item.index === navSteps.nextIndex}
                    runbook={runbook}
                    busy={busy}
                    onDone={finishRunbook}
                  />
                ) : (
                  <StepCard
                    key={item.step.id}
                    nav={item}
                    isNext={item.index === navSteps.nextIndex}
                    runbookOpen={open}
                    busy={busy}
                    actions={actions}
                    secrets={(runbook.secrets ?? []).filter(
                      (secret) => secret.step === stepRef(item.step),
                    )}
                    canSendToAgent={Boolean(runbook.canSendToAgent)}
                    values={values}
                    lastRunEnd={lastRunEnd}
                    isVisible={isVisible}
                    armed={kit.armed.has(item.step.id)}
                  />
                ),
              )}
            </div>
          </div>
        </div>
        {hasSteps && nav.wide && (
          <StepRail
            nav={navSteps}
            view={nav.view}
            height={nav.height}
            onGo={nav.goTo}
          />
        )}
      </div>
      {hasSteps && bar && <NextStepBar ctx={bar} />}
    </div>
  );
}

/** The newest end time of a run of any step; null before any ended. */
function newestRunEnd(runbook: Runbook | null): string | null {
  let newest: string | null = null;
  for (const step of runbook?.steps ?? []) {
    for (const run of step.runs) {
      if (run.running || !run.finishedAt) continue;
      if (newest === null || run.finishedAt > newest) newest = run.finishedAt;
    }
  }
  return newest;
}

/** Where the page remembers "Hide not needed" (1.4.6). */
const HIDE_NOT_NEEDED_KEY = "termix-runbooks.hideNotNeeded";

/** Whether this browser hides steps that are not needed. */
function readHideNotNeeded(): boolean {
  try {
    return window.localStorage.getItem(HIDE_NOT_NEEDED_KEY) === "1";
  } catch {
    // No storage here (a private window, blocked site data): show them.
    return false;
  }
}

function writeHideNotNeeded(hide: boolean): void {
  try {
    window.localStorage.setItem(HIDE_NOT_NEEDED_KEY, hide ? "1" : "0");
  } catch {
    // Not remembered; the switch still works on this page.
  }
}
