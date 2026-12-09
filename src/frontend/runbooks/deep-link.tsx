/**
 * Links that open a runbook: `<Termix address>/?view=runbook&id=<id>`.
 *
 * Termix renders a `?view=` link full screen, and keeps it across a sign-in
 * when the person was signed out. Under plugin API 2 (1.4.18) that page is a
 * frame: it cannot move the browser on to the app, and it has no page
 * address and no sessionStorage shared with the app. So the full-screen
 * page shows the runbook itself, with "Open in Termix", which notes the id
 * in the plugin's own localStorage (the shell keeps it for every frame of
 * Runbooks) and opens the app in a new browser tab, where the Runbooks tab
 * opens on that runbook. Send to terminal needs that app around it.
 */

import { useState } from "react";
import type {
  StandaloneViewProps,
  TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { PanelShell } from "@termix-ssh/plugin-sdk/ui";
import { ListChecks } from "lucide-react";
import { KindColorsProvider } from "../kinds/kinds";
import { useAddresses } from "../agents/use-address";
import { RunbookDetail } from "./RunbookDetail";

/** The `?view=` name of a runbook link. */
export const RUNBOOK_VIEW = "runbook";

const PENDING_KEY = "termix-runbooks:open-runbook";

/** How long a noted runbook waits for the app to open it. */
export const PENDING_MS = 10 * 60 * 1000;

/** A positive integer id, or null. */
export function parseRunbookId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string" || !/^[1-9][0-9]{0,15}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** Notes a runbook for the app to open, with the time it was noted. */
export function rememberRunbook(id: number, now = Date.now()): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ id, at: now }));
  } catch {
    // Without storage the person lands on the app without the runbook open.
  }
}

/**
 * The runbook a link noted, cleared whether or not it is valid. A note
 * older than PENDING_MS is dropped: localStorage outlives the browser tab.
 */
export function takePendingRunbook(now = Date.now()): number | null {
  try {
    const stored = localStorage.getItem(PENDING_KEY);
    localStorage.removeItem(PENDING_KEY);
    if (!stored) return null;
    const note = JSON.parse(stored) as { id?: unknown; at?: unknown };
    if (typeof note?.at !== "number" || !(now - note.at < PENDING_MS)) {
      return null;
    }
    if (note.at > now + 60_000) return null;
    return parseRunbookId(note.id);
  } catch {
    return null;
  }
}

/** The full-screen `?view=runbook` page: the runbook, and the way to the app. */
export function createRunbookLink(app: TermixApp) {
  return function RunbookLink({ params }: StandaloneViewProps) {
    const id = parseRunbookId(params.get("id"));
    const { termix } = useAddresses();
    const [missing, setMissing] = useState(false);
    const appLink = termix ? `${termix}/` : null;

    const open = appLink ? (
      <a
        href={appLink}
        target="_blank"
        rel="noreferrer"
        className="text-xs font-medium text-primary underline-offset-2 hover:underline"
        onClick={() => {
          if (id !== null && !missing) rememberRunbook(id);
        }}
      >
        {app.t("link.openInTermix")}
      </a>
    ) : null;

    return (
      <div className="flex h-full min-h-screen flex-col bg-background">
        <PanelShell
          icon={<ListChecks className="size-4" />}
          title={app.t("tab.title")}
          actions={open}
          // The runbook scrolls itself, as in the tab.
          scroll={false}
        >
          {id === null || missing ? (
            <p className="p-4 text-sm text-muted-foreground">
              {app.t("link.notFound", { id: params.get("id") ?? "" })}
            </p>
          ) : (
            <KindColorsProvider active>
              <RunbookDetail
                app={app}
                id={id}
                isVisible
                onMissing={() => setMissing(true)}
              />
            </KindColorsProvider>
          )}
        </PanelShell>
      </div>
    );
  };
}
