/**
 * The Runbooks tab: the list, one runbook, or the agent tokens, and a
 * runbook link that opens the tab on its runbook.
 */

import { useEffect, useState, type ReactNode } from "react";
import {
  useDocsUrl,
  usePermission,
  useTranslation,
  type TabProps,
  type TermixApp,
  type ViewLinkTabData,
} from "@termix-ssh/plugin-sdk/frontend";
import { BackButton, Button, PanelShell } from "@termix-ssh/plugin-sdk/ui";
import { toast } from "sonner";
import { ListChecks } from "lucide-react";
import { parseRunbookId, RUNBOOK_VIEW } from "./deep-link";
import { TokensView } from "../agents/TokensView";
import { KindColorsProvider } from "../kinds/kinds";
import { RunbookList } from "./RunbookList";
import { RunbookDetail } from "./RunbookDetail";

/**
 * The Runbooks icon. Plugin API 2 draws a registered icon in the shell by its
 * Lucide name, so it is Lucide's ListChecks (1.4.18), the manifest's icon.
 */
export const RunbooksIcon = ListChecks;

type View =
  { kind: "list" } | { kind: "runbook"; id: number } | { kind: "tokens" };

/** Runbook links the tab has acted on, as "<id>:<requestedAt>". */
const openedLinks = new Set<string>();

/**
 * The id a `?view=runbook` link gave the tab (ViewLinkTabData), as the link
 * wrote it, or undefined for none; null when the data is no runbook link.
 */
function readViewLink(value: unknown): { id: string | undefined } | null {
  const link = value as Partial<ViewLinkTabData> | null | undefined;
  if (!link || typeof link !== "object" || link.view !== RUNBOOK_VIEW) {
    return null;
  }
  const id: unknown = link.params?.id;
  return { id: typeof id === "string" ? id : undefined };
}

export function createRunbooksTab(app: TermixApp) {
  return function RunbooksTab({ isVisible, tab }: TabProps) {
    const { t } = useTranslation();
    const canManageTokens = usePermission("manage-tokens");
    const docs = useDocsUrl();
    const [view, setView] = useState<View>({ kind: "list" });

    // A runbook link opens the tab with { runbookId, requestedAt } as its
    // data; requestedAt tells a second link to the same runbook apart. On
    // Termix 26.12.1 the link opens the app itself (appViews, 1.4.21), with
    // { viewLink: { view, params } }, once per page load.
    const viewLink = readViewLink(tab?.data?.viewLink);
    const fromLink = viewLink !== null;
    const linkedId: unknown = fromLink ? viewLink.id : tab?.data?.runbookId;
    const linked = parseRunbookId(linkedId);
    const requestedAt = fromLink ? "link" : tab?.data?.requestedAt;
    useEffect(() => {
      if (linked === null && !fromLink) return;
      // Once per link, so a tab that mounts again stays where the person is.
      const request = `${String(linkedId)}:${String(requestedAt)}`;
      if (openedLinks.has(request)) return;
      openedLinks.add(request);
      if (linked === null) {
        // A link with a bad id or none: the list, with the reason the link
        // page gives (1.4.20).
        toast.error(t("link.notFound", { id: linkedId ?? "" }));
        setView({ kind: "list" });
        return;
      }
      setView({ kind: "runbook", id: linked });
    }, [linked, linkedId, fromLink, requestedAt, t]);

    let body: ReactNode;
    let leading: ReactNode = null;
    if (view.kind === "runbook") {
      const id = view.id;
      body = (
        <RunbookDetail
          key={id}
          app={app}
          id={id}
          isVisible={isVisible}
          onMissing={() => {
            toast.error(t("link.notFound", { id }));
            setView({ kind: "list" });
          }}
        />
      );
      leading = <BackButton onClick={() => setView({ kind: "list" })} />;
    } else if (view.kind === "tokens") {
      body = <TokensView />;
      leading = <BackButton onClick={() => setView({ kind: "list" })} />;
    } else {
      body = (
        <RunbookList
          isVisible={isVisible}
          onOpen={(id) => setView({ kind: "runbook", id })}
        />
      );
    }

    return (
      <PanelShell
        icon={<RunbooksIcon className="size-4" />}
        title={view.kind === "tokens" ? t("tokens.title") : t("tab.title")}
        leading={leading}
        docs={docs ?? undefined}
        // A runbook scrolls itself, beside its rail and above its bar; the
        // list (1.4.10) below its search box, beside its prompts.
        scroll={view.kind === "tokens"}
        actions={
          canManageTokens && view.kind === "list" ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setView({ kind: "tokens" })}
            >
              {t("tokens.title")}
            </Button>
          ) : null
        }
      >
        <KindColorsProvider active={isVisible}>{body}</KindColorsProvider>
      </PanelShell>
    );
  };
}
