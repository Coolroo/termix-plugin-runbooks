/**
 * The built-in Finish card (1.4.17): the page ends every runbook with it,
 * unless the runbook's last step is a Finish step of its own. It is not a
 * stored step: it has no number, no runs and no note, and the server never
 * counts it. Done on it marks the runbook done, as Mark done does.
 */

import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { Button, ListBadge } from "@termix-ssh/plugin-sdk/ui";
import { KindChip, kindStyle } from "../kinds/kinds";
import { formatTime } from "../ui/format";
import type { NavFinish } from "../nav/StepNav";
import type { Runbook } from "../api-types";
import { STATUS_TONE } from "./StepCard";

export function FinishCard({
  nav,
  isNext,
  runbook,
  busy,
  onDone,
}: {
  /** The card as the rail and the bar see it. */
  nav: NavFinish;
  isNext: boolean;
  runbook: Pick<Runbook, "status" | "closed">;
  busy: boolean;
  /** Done: asks about open steps, then closes the runbook. */
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { step, kind, color, state, kindRunbook } = nav;
  const closed = runbook.closed;
  return (
    <section
      className="border border-border p-3 outline-none focus-visible:ring-1 focus-visible:ring-ring"
      style={kindStyle.card(state, color)}
      data-step={step.id}
      data-kind={kind.id}
      data-state={state}
      data-finish-card={step.status}
      aria-current={isNext ? "step" : undefined}
      // The bar and the rail move the focus here, as to a step's card.
      tabIndex={-1}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{step.title}</h3>
        <KindChip
          kind={kind}
          step={step}
          runbook={kindRunbook}
          color={color}
          state={state}
        />
        <ListBadge tone={STATUS_TONE[step.status]}>
          {t(`step.status.${step.status}`)}
        </ListBadge>
        {isNext && <ListBadge tone="brand">{t("step.next")}</ListBadge>}
      </header>

      <p className="mt-2 text-sm">{t("finish.card.body")}</p>

      {runbook.status === "done" && (
        <p className="mt-2 text-xs text-muted-foreground" data-finish-closed>
          {closed
            ? t("finish.card.closedBy", {
                user: closed.by,
                time: formatTime(closed.at),
              })
            : t("finish.card.closed")}
        </p>
      )}

      {runbook.status === "open" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            data-finish-card-done
            disabled={busy}
            onClick={onDone}
          >
            {t("finish.done")}
          </Button>
        </div>
      )}
    </section>
  );
}
