/**
 * What the question before a settings step's Apply shows (1.4.15): the
 * plugin and scope, each change as the card shows it, and who writes it.
 */

import type { ReactNode } from "react";
import {
  SELF_PLUGIN,
  settingsRows,
  type CoreRead,
} from "../../shared/settings";
import type { Translate } from "../../shared/step-kinds";
import type { Step } from "../api-types";
import { valueText } from "./SettingsStepBody";

export function settingsDetails(
  t: Translate,
  step: Step,
  read: CoreRead,
): ReactNode {
  const spec = step.settings!;
  const rows = settingsRows(step.resolvedSettings ?? spec.values, read);
  return (
    <div className="flex flex-col gap-1 text-xs" data-settings-confirm>
      <span>
        {spec.plugin} · {t(`settingsStep.scope.${spec.scope}`)}
      </span>
      {spec.plugin === SELF_PLUGIN && (
        <span className="font-medium">{t("settingsStep.self")}</span>
      )}
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.key} data-settings-change={row.key}>
            <span className="font-mono font-semibold">{row.key}</span>
            {row.same ? (
              ` · ${t("settingsStep.same")}`
            ) : (
              <pre className="m-0 font-mono whitespace-pre-wrap break-all">
                {`${valueText(t, row.now)}\n→ ${valueText(t, row.asked)}`}
              </pre>
            )}
          </li>
        ))}
      </ul>
      <span className="text-muted-foreground">{t("settingsStep.asYou")}</span>
    </div>
  );
}
