import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import {
  createRunbookLink,
  RUNBOOK_VIEW,
  takePendingRunbook,
} from "./runbooks/deep-link";
import { createRunbooksTab, RunbooksIcon } from "./runbooks/tab";
import { NotifySetting } from "./agents/NotifySetting";
import { AdminStepColors, UserStepColors } from "./kinds/StepColorsSetting";

const TAB_ID = "runbooks";

export function activate(app: TermixApp): void {
  app.registerRailItem({
    id: TAB_ID,
    icon: RunbooksIcon,
    titleKey: "tab.title",
    kind: "tab",
    permission: "use",
  });
  app.registerTab(TAB_ID, createRunbooksTab(app), {
    icon: RunbooksIcon,
    titleKey: "tab.title",
    singleton: true,
    hostless: true,
    // `?view=runbook&id=<id>` links, which agents hand to people, open the
    // app on this tab in the same browser tab (Termix 26.12.1, 1.4.21). The
    // desktop app and older Termix show the link page instead.
    appViews: [RUNBOOK_VIEW],
    standalone: createRunbookLink(app),
    standaloneViews: [RUNBOOK_VIEW],
  });
  // The signing secret and Test button of agent notifications (1.4.0).
  app.registerSettingsComponent("notify-secret", NotifySetting);
  // A color per kind of step (1.4.1), for everyone and for each person.
  app.registerSettingsComponent("step-colors", AdminStepColors);
  app.registerSettingsComponent("step-colors-user", UserStepColors);
  // A runbook link's "Open in Termix" noted a runbook: open the Runbooks tab
  // on it once the shell has its tabs back. Under plugin API 2 every view
  // frame runs activate too, so only the background frame (or the page,
  // where there are no frames) takes the note (1.4.18).
  if (app.frame?.role === "view") return;
  app.tabs.onReady(() => {
    const runbookId = takePendingRunbook();
    if (runbookId === null) return;
    app.tabs.openTab(null, TAB_ID, {
      data: { runbookId, requestedAt: Date.now() },
    });
  });
  // In a frame, Termix starts a plugin's background frame at boot only when
  // it keeps working on its own. Listening to the tabs makes it so: the app
  // that "Open in Termix" opened then takes the note at once (1.4.18).
  if (app.frame) app.tabs.onChange(() => {});
}
