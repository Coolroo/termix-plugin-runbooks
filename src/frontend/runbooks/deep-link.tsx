/**
 * Links that open a runbook: `<Termix address>/?view=runbook&id=<id>`.
 *
 * Termix renders a `?view=` link full screen, and keeps it across a sign-in
 * when the person was signed out. Under plugin API 2 (1.4.18) that page is a
 * frame: it cannot move the browser on to the app, and it has no page
 * address and no sessionStorage shared with the app. Send to terminal does
 * not work there, so the page shows no steps (1.4.19): only the runbook's id
 * and title, and "Open in Termix", which notes the id in the plugin's own
 * localStorage (the shell keeps it for every frame of Runbooks) and opens
 * the app in a new browser tab, where the Runbooks tab opens on that runbook.
 *
 * From Termix 26.12.1 the link opens the app itself, on the Runbooks tab
 * (appViews, 1.4.21), and this page shows only in the desktop app and on an
 * older Termix.
 */

import { useEffect, useState } from "react";
import {
  usePluginApi,
  type StandaloneViewProps,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { Button } from "@termix-ssh/plugin-sdk/ui";
import { ListChecks } from "lucide-react";
import { useAddresses } from "../agents/use-address";
import { errorBody, type Runbook } from "../api-types";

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

/**
 * The runbook's title from one plain read; "" while unknown or when the
 * read fails, and null when the runbook is not there for this person.
 */
function useRunbookTitle(id: number | null): string | null {
  const api = usePluginApi();
  const [title, setTitle] = useState<string | null>("");
  useEffect(() => {
    if (id === null) return;
    let live = true;
    api
      .get<Runbook>(`/runbooks/${id}`)
      .then(({ data }) => {
        if (live) setTitle(typeof data?.title === "string" ? data.title : "");
      })
      .catch((error: unknown) => {
        const { status } = errorBody(error);
        // The page still offers the app on any other error.
        if (live && (status === 404 || status === 403)) setTitle(null);
      });
    return () => {
      live = false;
    };
  }, [api, id]);
  return title;
}

/** The one large button, full width on a phone. */
const BIG_BUTTON = "h-12 w-full px-8 text-base sm:w-auto sm:min-w-64";

/** The full-screen `?view=runbook` page: which runbook, and the way to the app. */
export function createRunbookLink(app: TermixApp) {
  return function RunbookLink({ params }: StandaloneViewProps) {
    const id = parseRunbookId(params.get("id"));
    const { termix } = useAddresses();
    const title = useRunbookTitle(id);
    const missing = id === null || title === null;
    const appLink = termix ? `${termix}/` : null;
    // A link to no runbook only takes the person back to the app (1.4.20).
    const label = app.t(missing ? "link.backToTermix" : "link.openInTermix");

    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="flex w-full max-w-md flex-col items-center gap-4 text-center">
          <ListChecks className="size-10 text-muted-foreground" />
          {missing ? (
            <p className="text-sm text-muted-foreground">
              {app.t("link.notFound", { id: params.get("id") ?? "" })}
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground">
                {app.t("link.runbook", { id })}
              </p>
              {title ? (
                <h1 className="text-xl font-semibold break-words">{title}</h1>
              ) : null}
            </div>
          )}
          {appLink ? (
            <Button asChild size="lg" className={BIG_BUTTON}>
              <a
                href={appLink}
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  if (id !== null && title !== null) rememberRunbook(id);
                }}
              >
                {label}
              </a>
            </Button>
          ) : (
            <Button size="lg" className={BIG_BUTTON} disabled>
              {label}
            </Button>
          )}
          {missing ? null : (
            <p className="text-sm text-muted-foreground">
              {app.t("link.opensInApp")}
            </p>
          )}
        </div>
      </div>
    );
  };
}
