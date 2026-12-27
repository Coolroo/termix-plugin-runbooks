# Changelog

## 1.4.29

### Added

- **A settings step can add or remove single items in a list setting, and the card shows only what changes** (termix T-058; the owner, 2026-12-25: "they should be able to add individual rules, and it shouldn't show the rest, just what's changed"). Before, a step sent the whole list, so the card showed two full lists, and a step could remove an item that someone added after the agent wrote it.
  - A value in `settings.values` may be a list edit, `{ "$add": [...], "$remove": [...] }`: it adds each item that is not in the list and removes each one that is. Either part may be left out, not both. `{{name}}` fills inside the items. Items compare as JSON with their keys in order, so object items work too. A whole list still replaces the list.
  - A list edit works on `list` and `multiselect` fields, and on a `json` field that holds a list now. The card refuses it on any other field, with Apply off.
  - For a list, the card shows one line `+ item` for each item added and `- item` for each item removed, then "N other items do not change"; **Show all** shows the whole list now and after. A whole list asked shows its change the same way. The confirm before Apply shows the same lines.
  - **Apply** reads the list again at the click, merges the edit and writes the whole list, so an item added since the card read it stays.
  - Through Termix's prompt (another plugin's settings, from a frame), the page cannot read the list, so Termix merges it: Runbooks sends the edit as `edits` only to a core that says it takes them (`app.settingsChangeFeatures.listEdits`). On an older Termix the card says that list edits need a newer Termix, with Apply off. The core part is an upstream Termix pull request.
  - The run lines for agents say only the change, such as `openbao-secrets admin allowedAppPaths: + "a/b", - "c/d" (12 others kept)`, also for a whole list when the list before is known. The run's `settings` keeps the edit as `asked`, and the whole lists as `before` and `after`.
  - The agent help (MCP and docs/agent-api.md) and docs/index.md describe list edits, with an example.

### Changed

- **The OpenBao Secrets `allowedAppPaths` examples are lists** (termix T-057). Secrets 1.0.8 keeps that setting as a JSON list, and Termix refuses a string there. The code comment and the tests that used a string for it now use a list, or Secrets' string field `kvMount`.

## 1.4.28

### Changed

- **Arm alone runs a recovery step, and Arm is in the box, under the reason** (termix T-054; the owner, 2026-12-19, after the live test of 1.4.24). In 1.4.24 the person pressed **Show** at the far right of the box, then **Arm…**, then the step's own **Run** with a second confirm. Now a recovery step that may be used shows the step at once, and **Arm** sits right under its reason. Arm asks one question, with the reason, the rule and, for a command, the host and the exact command; its confirm does the step:
  - **Arm and run…** runs a command or a sequence on a host that Run may start, with no second confirm;
  - **Arm and mark done…** marks a step with no command done;
  - **Arm…** on any other step (terminal only, outside Termix, a VM action, a decision, settings, a secret) shows its controls after the question, since they need something from the person first. **Disarm** hides them again.
- **Show and Fold are gone.** A recovery step that waits on its rule, or is not needed, is still one line in its striped box, with no Arm. The stripes, the **Recovery** heading, never Next, Not needed and the server's 409 `recovery` stay as in 1.4.24.
- The agent help (MCP and docs/agent-api.md) and docs/index.md say how Arm works now, and ask agents for a reason the person can judge in one line.

### Security

- **The lock file has no known vulnerability with a fix** (termix T-056). CI's osv-scanner found 8 on 2026-12-22, all in build and test tools, none in the plugin pack: they change no code in the built `backend.js` and `frontend.js`.
  - glob 12.0.0 → 14.0.9 with an `overrides` entry in package.json (GHSA-3g3m-2fjr-6pw4). The plugin SDK's OpenAPI step (`@deadendjs/swagger-jsdoc`) asks for glob ^12, which has no fix. glob 14 brings minimatch 10.2.6 → 11.0.21 (GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249) and no longer needs cross-spawn 7.0.6 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f).
  - parse5 8.1.0 → 8.1.1, through jsdom, for the tests (GHSA-wp8c-jm64-5g84).
  - vite 8.3.6 → 8.3.7, through vitest, for the tests (GHSA-p4f5-76q4-ffq7).

## 1.4.27

### Fixed

- **A sequence goes on to its own time limit, past 10 minutes** (termix BUG-033, T-055; runbook 344, 2026-12-22). A wait with `within` 720 s stopped at 10 min 4 s, failed as interrupted, because the person's rights for a sequence came from one `ctx.asUser` call, and Termix ends its token 10 minutes after the press. Now:
  - The run holds the person's rights and takes new ones every 5 minutes, with `ctx.asUser` for the same person from inside the rights it still holds. Termix keeps the same session and scopes and checks each call as before; the run lets them go when it ends. Runbooks never acts as another person and gets no right the person did not have.
  - Only what needs the person goes with those rights: the access check before each item and attempt, each connection, an event's checks and the audit lines. The run's own records (items, attempts, output, its end) are written as Runbooks itself, as its end already was (BUG-032).
  - When Termix refuses new rights, the person's next call fails as before: the item stops with "you can no longer connect to this host", and the run's end is written. An audit line Termix refuses goes to the plugin's log.
  - A VM step does the same for its reads past HAW's wait, its end and its audit line, so a wait of 600 s ends at its own limit too.
- **A sequence's run keeps its items' output when it ends without its runner** (BUG-033). The run got the joined output only at its normal end, so a run that ended as interrupted, or that the sweep or a read ended, showed an empty `stdout` (runbook 344: ten attempts, each printed a line). It now keeps what its items printed. Live output is written as Runbooks itself too.
- The error of a sequence or VM step that still could not go on or write its end no longer names the 10 minutes: "interrupted: Runbooks could not go on with this run or write its end".
- docs/security.md and docs/agent-api.md say how the rights are kept.

## 1.4.26

### Fixed

- **A sequence's run no longer stays "running" after its items stop** (termix BUG-032; runbook 308, 2026-12-18). A sequence goes on with the rights of the person who pressed Run, and Termix ends them 10 minutes after the press. A wait of 15 minutes (every 30 s) could then not write its next attempt: its runner wrote only a log line and went away, and the stored run stayed running. Stop said "This step is not running" and an agent's `amend` got 409 `running`, until Termix restarted. 1.4.25 (BUG-031) fixed this for a plain Run only. Now:
  - A sequence writes its end as Runbooks itself, as a Run does.
  - A sequence or a VM step that cannot go on or write its end ends at once, failed as interrupted, with its item that ran and a `step-failed` event. Its error says the run keeps the person's rights for 10 minutes only.
  - A sweep every minute ends each run that is stored as running with nothing in the plugin behind it, also when nobody reads its runbook. Stop, a read, `amend` and step-done end such a run as before.
- The manifest lists the sweep's schedule (`lost-runs`, every 60 s).

## 1.4.25

### Fixed

- **A run no longer stays "running" for ever after its command is gone** (termix BUG-031; runbook 314, 2026-12-18). Under plugin API 2, a Run keeps the person's rights for 10 minutes from the press. A step with a time limit of 10 minutes (600000 ms) ends after them, so its end could not be written: the run stayed running, Stop said "This step is not running", `amend` refused the step (409 `running`) and later agent steps got 409 `order`, until Termix restarted. Seen on an interactive step that waited for input at a `read` prompt. Now:
  - A Run writes its end as Runbooks itself, with no person's rights: it ends at its time limit, also after 10 minutes. Only its audit line needs the person, and goes to the log when Termix refuses it.
  - A run stored as running whose command is gone (lost) ends, failed: **Stop** ends it as `stopped by <user>`, and a read of its runbook, an agent's `amend` or step-done ends it as interrupted. Its error says its command was no longer running.
  - A Run whose end could not be written for another reason ends the same way at once.
  - The time limit counts from the request: a command whose channel or terminal the server never opens times out too.
- **A step a person skipped while its run was open stays skipped** when Termix restarts. The sweep at start failed it, with a `step-failed` event; now it ends only the run.

## 1.4.24

### Added

- **Recovery steps: a way back is its own kind of step, never the next one** (termix T-053; the owner, 2026-12-17). A step that undoes a change was a plain step with a `when` rule, so after a failed step it sat next in the list. On 2026-12-17 a sub-step fixed the failure, but the way back stayed next, and the owner ran it: it paused a build machine and turned a working system off. A step with `recovery: { "reason": "..." }` now:
  - is never next: Next, the bar (N), the list's next kind, `agent-turn`, the order (no 409 `order`), the next step's wait timer and the progress pass over it while it has not run;
  - shows folded in its own box with a black and red striped outline (light and dark themes), a siren icon and a **Recovery** heading: one line while its rule waits ("Not shown yet: only if step 6 failed") or does not hold ("Not needed: ..."), and **Show** while it can be used;
  - runs only once armed: **Arm…** asks with the step, its reason and its rule, and only then do its buttons show; each still asks as usual. The server refuses every start that was not armed with 409 `recovery` (Run, Send to terminal, Done or Failed by hand, Make it or Save, Confirm, the VM button, Apply). **Disarm**, its end, or a reload put it back;
  - reads a failure that a later sub-step fixed as fixed: when the last sub-step of the failed step that ended (6a, 6b) is done, its status rule on that step no longer holds, and its condition says `fixedBy` and "step 6 failed, but step 6b fixed it". A replacement is read in the failed step's place, as before.
- New step kind **Recovery** (red, siren icon), with its own color in the step color settings. A recovery step cannot be an agent step (400).
- Migration 0026 adds `steps.recovery`.
- The agent help (MCP and docs/agent-api.md, "Recovery steps") and docs/index.md say how it works, and tell agents to make every way back a recovery step.

## 1.4.23

### Changed

- **A settings step applies another plugin's settings again, through Termix's own prompt** (termix T-050). Since 1.4.18 Runbooks' screens run in a frame, which may write only Runbooks' own settings, so a step for another plugin (such as OpenBao Secrets' allowed app paths) said **Set these by hand**. On Termix 26.12.2 and later, which has `app.requestSettingsChange` (termix T-049, Termix-SSH/Termix#2145), the card shows the values asked and **Apply** opens Termix's prompt: the plugin, the scope, the step as the reason, and each value now and the new value, secrets only as set or not set. Termix saves them with the person's own session and checks. The step is done, or failed with Termix's words for each key; the run has no values before, since the frame may not read them, and its lines say `? -> ["a","b"]`.
- **Cancel in Termix's prompt changes nothing**: the step stays open and no run is kept. Runbooks checks the step's questions (repeat, order, wait, `when`) first, with a new check-only `check: true` on `POST /steps/{id}/settings`, and opens the run only once Termix answered.
- **Press Apply again when Termix asks for a new click.** Termix opens its prompt only within seconds of a click on the page; when a question took longer, the card says so, and the next **Apply** does not ask the same questions again.
- **Stock Termix 26.12.0 and 26.12.1 keep Set these by hand**, as in 1.4.22: Runbooks looks for the call and still needs only Termix 26.12.0. A step for Runbooks itself applies as before, with its own confirm.
- The agent help (MCP and docs/agent-api.md), docs/index.md and docs/security.md say how the prompt works.
- **The settings step examples give `allowedAppPaths` as a list of strings** (termix f-bfbbd194), the form OpenBao Secrets 1.0.8 keeps it in: `["{{app}}/wyatt-pc"]`. Termix refuses that field as text with new lines. `{{name}}` fills inside list items, as in any string of a step's values.

## 1.4.22

### Changed

- **One click or tap copies a value in `code`** (termix T-052; the owner, 2026-12-16). Selecting text with the mouse or a finger is unreliable in Termix, so paths, names and commands were hard to copy. Each inline code span in a step's text, the runbook's summary and a decision's options now copies its exact text on a click, a tap, or Enter or Space after Tab. It shows **Copied** beside it for a moment, and a message when the browser does not allow the copy. A pointer, a hover color and the title "Click or tap to copy" show that a span copies. Code inside a link stays a link. It uses the same copy as the Copy buttons, and stock Termix runs it.
- **Code blocks in a runbook's summary also have a Copy button**, as code blocks in a step's text have.
- The agent help for `body`, `expect`, `summary` and a decision option's `description` (MCP and docs/agent-api.md) tells agents to wrap each value the person copies in backticks.

## 1.4.21

### Changed

- **A runbook link opens the Termix app on the runbook, in the same browser tab** (termix T-047; the owner, 2026-12-10). On Termix 26.12.1 or later, `?view=runbook&id=N` opens the whole app, after a sign-in when needed, with the Runbooks tab on that runbook, and Termix drops the link from the address. There is no link page and no second browser tab. A bad id, or a runbook the person may not see, opens the list with the same message as the link page. Runbooks uses `appViews` on its tab (Termix-SSH/Termix#2172, plugin SDK 2.13.1), which stock Termix 26.12.1 has; it needs no patched Termix.
- **The link page stays for Termix 26.12.0 and the desktop app**, which ignore `appViews`: there the link still shows the runbook's number and title and **Open in Termix**, as in 1.4.20. Runbooks still needs Termix 26.12.0 or later.

## 1.4.20

### Changed

- **A runbook link to no runbook says Back to Termix** (BUG-029; the owner, 2026-12-11). For a bad id, or a runbook the person may not see, the link page's button said **Open in Termix**, though there is no runbook to open. It now says **Back to Termix**, and opens the app as before, with no runbook noted.
- **The link page no longer explains Send to terminal** (BUG-028; the owner, 2026-12-10). The line under **Open in Termix** now says only that the runbook opens in the Termix app, in a new browser tab.

## 1.4.19

### Changed

- **A runbook link no longer shows the runbook** (BUG-027; the owner, 2026-12-10). `?view=runbook&id=N` opened the runbook full screen, but Send to terminal did not work there: the page is a frame, with no Termix app around it. The page now shows only the runbook's number, its title (one plain read) and one large **Open in Termix** button, with a line that says the runbook opens in the app. The button opens Termix in a new browser tab with the Runbooks tab on that runbook, as in 1.4.18. A bad id, or a runbook the person may not see, still says so. The link does not change. Upstream Termix 26.12.0 runs it; it needs no patched Termix.

## 1.4.18

### Changed

- **Runbooks needs Termix 26.12.0 and runs on plugin API 2** (termix T-031). Termix 26.12.0 runs a plugin's server part in its own process and its screens in sandboxed frames. The manifest asks for `engine.termix >=26.12.0` and `engine.api ^2.9`, and lists what that process does: the notification job (`sandbox.schedules`, id `notify`, every 30 s) and the two registry keys OpenBao Secrets and HAW hand their keys to (`sandbox.registry`). `contributes.uses` names the terminal actions Send to terminal calls (`terminal.listSessions`, `terminal.open`, `terminal.sendToSession`). Plugin SDK 2.12.0. Termix 26.11 cannot install this release: stay on 1.4.17 there.
- **Termix API keys are refused where a person acts, as before** (Termix-SSH/Termix#1991). Termix 26.12.0 tells a plugin again when a request came with a Termix API key (`req.apiKeyId`), and Runbooks refuses such a request (403) on every route where a person acts: Run, Send to terminal, Mark done or failed, Skip, Reopen, notes, decisions, secret steps, VM steps, settings steps, the runbook's status, folders, Send to agent, the agent tokens and the notification settings. A key may still read runbooks. Agents' own `rbk_` tokens are not Termix API keys and work as before.
- **The agent API asks Termix for the `Authorization` header** on its public routes (`publicAuthorization`): plugin API 2 strips it otherwise, and every agent call answered 401. Termix never passes its own sessions or API keys there.
- **A Run, a sequence and a VM step go on as the person through `ctx.asUser`.** Under plugin API 2 a request's rights end 30 seconds after the answer, so a longer run kept printing but never ended (it stayed "running"). The work now has rights of its own for 10 minutes from the press, as long as a step's time limit; docs/security.md "Plugin API 2" says what is left.
- **VM steps let HAW VM Manager 1.0.7 wait** (`haw.vms` 1.2.0): Runbooks asks HAW to wait for the state inside the one call (`waitFor`, at most 540 s) and reads the VM itself only past that, or with an older HAW. The live output no longer lists each state the VM passes through while HAW waits, and Stop takes effect when HAW answers.
- **Settings steps on Runbooks itself still apply; on another plugin they ask to set the values by hand.** In a frame, Termix sends a plugin's core requests only for its own settings, so **Apply** on a settings step for `runbooks` works as before, and a step for another plugin shows **Set these by hand**, with **Open Plugins** and **I set them**.
- **A runbook link opens the runbook full screen**, with **Open in Termix**, which opens the app in a new browser tab with the Runbooks tab on that runbook. A frame cannot move the browser on to the app, as the link did before. Send to terminal needs the app around the runbook. Runbooks' background frame listens to the tabs, so Termix keeps it running and the new tab opens the runbook at once.
- The Agent tokens page reads the agent API's address from the server (`GET /address`): a frame has no address of its own.
- The tab and rail icon is Lucide's ListChecks, which the shell draws by name.
- An http wait item that Termix itself reaches looks the host's name up through Termix (`ctx.network.lookup`, new capability `network:probe`, one address of each family): a plugin process may not use DNS itself.

### Fixed

- **Secret steps found OpenBao Secrets missing under plugin API 2, or there when it was not.** Runbooks now awaits the service and asks Termix who provides it (`ctx.services.providers`): under plugin API 2 a service handle is a Promise, and it answers every method name. The same for HAW VM Manager, and the registry key Runbooks hands OpenBao Secrets is awaited.

### Removed

- A sequence no longer learns from the SSH server's version that a host runs Windows: plugin API 2 does not pass it. A Linux-only wait event on a Windows host fails with the host's own error instead of Runbooks' early refusal.

## 1.4.17

### Added

- **Every runbook ends with a Finish card** (f-fecad891; the owner, 2026-12-08). Agents no longer write a Finish step. The runbook page shows a Finish card after the last step of every runbook, old runbooks too, with the Finish kind's flag and color and **Mark this step done to close the runbook.** It is not a stored step: no migration, and step numbers, `progress`, adds and amendments do not change. A runbook whose last step already is a Finish step shows no card. **Done · closes the runbook** on the card marks the runbook done through the status route, as **Mark done** does: one `runbook-done` event, and the captured secrets are deleted. While steps are open (pending, and needed, counted as for a Finish step), the page asks first: **Finish and close the runbook** or Cancel; the card has no step to only tick.
- When no step is left to do, the bar names the Finish card: **Go to step** (N) goes to it, and the rail shows it as its last dot. The caption and the progress line keep the server's numbers; the rail's later count does not count the card. On a done runbook the card is done and says who marked the runbook done, and when; on an abandoned runbook it is not done, as the open steps are. Reopen makes it not done again. The page's runbook (`GET /runbooks/{id}` for the person) has `closed: { by, at }` from the newest `runbook-done` event, or null; agent answers do not change. docs/index.md "Finish a runbook", docs/faq.md.

### Changed

- create_runbook's help says how a Finish step closes the runbook, and now that Runbooks ends every runbook with a Finish card: an agent writes its own last step titled "Finish ..." only for its own text (for example "Finish: the agent closes T-12"), and that step replaces the card. docs/agent-api.md "The Finish step" and the habits for agents say the same.

## 1.4.16

### Changed

- **Done on the Finish step also marks the runbook done** (f-e5174769; the owner, 2026-12-07). The person ticked Finish, then also pressed **Mark done** at the top. Now Done on the runbook's Finish step (the last step, with no command, whose title starts with "Finish") closes the runbook in the same request, as **Mark done** does: one `runbook-done` event with reason `done`, and the runbook's captured secrets are deleted. The answer is the closed runbook, so the header, the bar (**Runbook Done**) and the list show it without a reload. The step's button says **Done · closes the runbook**. The audit line of the step says ", which closes the runbook".
- While other steps are still open (pending, and needed), the page asks first, with the number of steps not done: **Finish and close the runbook** (the default) or **Only tick this step**, which sends `keepOpen: true` and keeps the runbook open. Done, failed, skipped and replaced steps, and steps not needed, are not open. Failed on a Finish step, and Done on any other step, close nothing; a runbook already done or abandoned is refused as before (409), and Reopen changes no other step. An agent step is never a Finish step. The status route and the Finish step share one way to close a runbook. docs/index.md "Finish a runbook", docs/faq.md, docs/agent-api.md "The Finish step".

## 1.4.15

### Added

- **Settings steps** (f-b1307b00; the owner, 2026-12-07). A step's `settings` field `{ plugin, scope, values }` asks a person to change a few of one plugin's settings, in the `admin` (default) or `user` scope; `plugin: "runbooks"` is Runbooks itself. The card reads the plugin, its fields and the values now from Termix with the person's session, and shows one row per key: the field and its type, the value now and the value asked, or **same**, as text. **Apply** asks with the list of changes, then opens the step's run for exactly that request, and the person's own browser writes the values through core's settings routes, as Termix's Plugins screen does, then ends the run with Termix's answer and tells open settings views (`termix:plugin-settings-changed`). Nothing is granted to the agent or to Runbooks: Runbooks' backend never writes settings. Apply is off, with the reason, for a plugin that is not installed, a role that cannot change its settings (`admin.plugins.manage`), a key it does not declare and a `secret` or `custom` field. When the page cannot reach Termix's settings, the card says **Set these by hand**, with **Open Plugins** and **I set them**. New kind **Change settings**, with its own icon and color.
- Strings in `values` take `{{name}}` as a command does; Apply waits until each is set. A value of a step hidden from agents or a secret's name is refused when the step is written (400) and at Apply (400 `hidden-value`). The usual gates apply: the revision, the request's hash (409 `stale`), the order, the wait timer, the `when` rule and the repeat guard (the same request in 24 hours).
- A settings run (mode `settings`) keeps `settings: { plugin, scope, keys, asked, before, after, errors, status, manual }` and one output line per key (`openbao-secrets admin allowedAppPaths: "a" -> "a,b"`), which `when` rules read. A hidden step shows agents the plugin, scope, keys and status with no values. A secret or custom field's value is never printed: the card shows its value now as **set** or **not set** and hides the value asked, and a run keeps `"[secret field]"` for it (`settings.hiddenKeys`), in its lines, for the person and for agents. Routes `POST /steps/{id}/settings` and `POST /steps/{id}/settings/end`. REST and MCP take `settings` on create, add, update and amend. Migration 0025 (`steps.settings`, `runs.settings`). docs/agent-api.md "Settings steps", docs/security.md "Settings steps".

### Changed

- The manifest's feature list keeps one line for Send to terminal, so the settings steps line fits its 20 lines.

## 1.4.14

### Fixed

- **A runbook marked done shows as finished, though a step was left pending** (BUG-026; the owner, 2026-12-01). The server still names the first pending step as the next one after a runbook closes, so the bar under a done runbook said "Next · step 9 of 9", offered **Go to step**, and stopped the progress line short; the step's card kept its **Next** badge and the rail pinned it. A runbook that is done or abandoned now has no next step on the page: the bar says **Runbook Done** (or **Runbook Abandoned**), a done runbook's line runs to the end, and an abandoned runbook's line still stops at the steps that ended. Five of the 96 done runbooks showed this, runbook 151 among them.
- **The step rail's line counts every ended step** (BUG-026). It ran to the last done step only, so it stopped before skipped, replaced and not-needed steps. It now runs to the last step with nothing left to do, as the bar's line does.

## 1.4.13

### Fixed

- **The progress line under a runbook goes to the end when no step is left** (BUG-025; the owner, 2026-11-27). The line in the bar, and the strip on a phone, counted only done, skipped and replaced steps, so a runbook with steps not needed (their when rule did not hold) or a failed step stopped short while the bar said all steps were done: runbook 150 stopped at 25 of 32. Steps not needed now count as ended, and with no step left the line runs to the end. An abandoned runbook's line still stops at its ended steps.

## 1.4.12

### Changed

- **Send to terminal goes back to the paste box** (BUG-024; the owner, 2026-11-26). The reading of the terminal from 1.4.10 and 1.4.11 still left the **Mark done** box empty on the owner's phone, for a cause not yet found. Send to terminal now only types the command, as before 1.4.10: the person presses Enter, then pastes the output into the box. The toast says so again. Runs from 1.4.10 and 1.4.11 keep their `outputSource`; new runs are `"pasted"`. The reading's code and tests stay for a later fix. The agent API guide again says to tell the person to paste.

## 1.4.11

### Fixed

- **Send to terminal fills the Mark done box with bash 5.3** (BUG-024). On Enter, bash 5.3 draws a pasted command of one row again by a carriage return and a move right past the prompt. The reading started its copy of the row at the left edge, so the command did not match there, and the box stayed the empty paste box. This happened whenever the prompt and the command fit on one row: on a PC always, on a phone when the screen is wide enough. The reading now starts after the noted prompt and a space, as the terminal shows it. A command that wraps worked before and still works. Tests replay bash 5.3.9 recorded on home-server at 80, 54 and 40 columns.

## 1.4.10

One release for the work planned as 1.4.9 (output read from the terminal), sequences with waits and wait events, and folders in the list. 1.4.9 was never released.

### Added

- **Sequences** (T-034). A step that Termix runs on a host may be a `sequence` of 1 to 20 items instead of one command: `run` items (a command with its own `label`, `checks`, `captures`, `timeoutMs`, `interactive` and `onFail`), `delay` items (1 to 3600 seconds, with a `reason`; a timer in Termix, nothing runs on the host) and the waits below. One **Run** runs the items in order as the person who pressed it, also with the page closed. The step card lists each item with its state (waiting, running, passed, failed, skipped), its time, its live output and a delay's countdown with **Skip**. A failed item stops the sequence and fails the step, unless it has `"onFail": "continue"`. **Stop** ends the item that runs; after a stop, a failure or a Termix restart, **Continue from item N** starts a new run that keeps the items that passed (409 `changed` when the sequence or its values changed). Before each item after the first, Runbooks checks that the person may still connect to the host. A step's `workdir` (an absolute path) runs every run item as `cd -- '<workdir>' && <command>`, and works on a one-command step too. An item's captures fill `{{name}}` in the items after it. Each run of a sequence step has `items`, one record per item; agents get one `step-done` or `step-failed` event for the step, not one per item. Not on a sequence step: `stdin`, `secretCaptures`, `where`, `owner: "agent"`, `runIn: "terminal"` (Send to terminal is refused). REST and MCP take and show sequences; a hidden step hides each item's output, captures and error. Migration 0021.
- **Wait items and retry** (T-036). A `wait` item runs a command until its checks pass, on a schedule: `within` (required, up to 7200 seconds), `attempts` (up to 500), `every` (default 5 s), `backoff` (`fixed`, `linear`, `exponential` with `factor`), `maxDelay`, `jitter` (`none`, `full`, `equal`) and `stopIf` checks that fail it at once. A `run` item's `retry` runs a flaky command again on the same schedule, with `retryOn` (`exit`, `check`, `timeout`, `connect`). The card shows the planned schedule ("up to 120 attempts, every 30 s, at most 1 h"), which the person approves with the commands, then attempt dots, the attempt counter, a countdown with **Try now** and the earlier attempts folded. One Run press covers every attempt: attempts never ask the repeat question. Each attempt is kept (`attempts` on the item, with `why` it did not pass); the step has `attempt` and `schedules` for agents. An attempt's output is read on its own (`GET .../runs/{runId}/items/{item}/attempts/{attempt}`, MCP `get_attempt`). A Termix restart fails the waiting item as interrupted; Continue starts it again. Migration 0022 (`run_attempts`).
- **Wait events** (T-038): items that wait until a state holds, checked by Termix itself, on the wait schedule, with no loop, `grep` or `test` on the host. `container` (`healthy`, `running`, `exited`, `gone`; one fixed `docker container inspect`), `unit` (`active`, or `finished` with `Result=success` since the step started; one fixed `systemctl show`), `log` (a line in a container's log or a unit's journal, written after the step started, matches `pattern`, or `failPattern` fails it), `http` (status and text of an address), `port` (`open` or `closed` on the host's loopback), `file` (`exists`, `nonEmpty`, `gone`, over SFTP; `sudo: true` for one fixed `sudo -n stat`) and `job` (a long command started with `sudo -n systemd-run` as a transient unit, followed to its end with its journal streamed, then unloaded; past the 10-minute limit of one command). Each check is an attempt whose `result` says the state in fixed words (`healthy`, `exited (1)`, `port closed`, `HTTP 503`, `forwarding refused`). A state that cannot turn good (a container that exited or restarted, a failed unit, permission denied) fails the item at once. Names, paths, units and URLs are checked when written and go into the fixed commands quoted after `--`. Linux-only events are refused (400 `linux-only`) for a host tagged `windows` and fail at once on a host whose SSH server says it is Windows. The card shows each event's icon, what it checks, its attempt dots and the last state. Migration 0023 (the attempt's `result`).
- `port`, and `http` to the host's own loopback (`127.0.0.1` or `localhost`), open a TCP channel from the host through the SSH connection, always to the literal `127.0.0.1` (the URL keeps `localhost` for the `Host` header and the certificate). The host's SSH key needs `permitopen="127.0.0.1:*"` and `permitlisten="127.0.0.1:1"` instead of `no-port-forwarding`; a refused channel fails the item at once with words that say so, never as a closed port. `::1` (`[::1]` in a URL) is refused when written: "write 127.0.0.1; Termix's SSH key allows forwarding to 127.0.0.1 only". Any other `http` URL must be `https://` and goes from Termix through core's `ctx.fetch`, with no redirects followed; the certificate is always checked.
- **Admin setting: Extra trusted CAs for http checks (PEM)** (`httpCaPem`). CA certificates, such as a home CA, that `http` items trust besides the public roots. Only Runbooks' http checks use them.
- **No sleep in commands** (T-034, owner's rule 2026-11-19). Runbooks refuses a command that waits a fixed time when a runbook is created, steps are added, a step changes or is amended: 400 with `code` `sleep` and a message that points to the `delay`, `wait` and event items. It reads `sleep` as the shell reads the word (`sleep -- 5`, `sleep${IFS}5`, `s''leep 5`, `time.sleep(5)`), `Start-Sleep`, `timeout /t`, `read -t <n>`, `timeout <n>` before a command that never ends, and `ping -n`/`-c` used as a delay; also in wait and job commands, and in values once filled (a Run whose values make a command wait is refused). Steps stored before keep running. **Admin setting: Refuse sleep in commands** (`banSleep`), on by default.
- **Captured values need a pattern** (BUG-022 M3, owner's choice 2026-11-23). A value captured from output may go into a later command, an event's name, path or URL only when what captures it has a `value` check with `matches`; otherwise the change is refused with 400 `captured-value`. At run time the value must match that pattern as a whole, or the item that uses it fails before it runs.
- **Folders, sections and search in the list** (T-040). The Runbooks list has three sections, **Open**, **Done** and **Abandoned**, each with its count; Open starts expanded, the others collapsed. Inside each, runbooks are grouped by folder, A to Z, with **No folder** last, each folder with its count. Each person's collapsed sections and folders are kept on the server (a hidden per-user setting, `listCollapsed`). A search box keeps the runbooks whose title has every word typed. **Move to folder** on each row and on the runbook page, and **Rename** on a folder row, work on any status, change nothing else, and are in Termix's audit log. A folder is one level: 1 to 60 characters, no `/`; a name that is an existing folder in other letters gets its spelling. Agents set `folder` on create and `PATCH` (REST and MCP; a `PATCH` with only `folder` changes no status, revision or event) and list one folder with `GET /runbooks?folder=...` or `list_runbooks`. Migration 0024 (`runbooks.folder`).
- **Send to terminal fills the Mark done box with its own output** (T-249). The person no longer copies the output from the terminal, which a phone cannot do. Once the person presses Enter in the terminal, the **Mark done** box fills with what the command prints, and follows the terminal until the person changes the text. It only fills the box: a line above it always says "Check the text before you save it" (or "The terminal waits for a password"), and it never says the command finished (BUG-021, owner's choice 2026-11-23: guessing where the output ends is what kept failing). **Read again** reads the terminal again and puts its text back after a change. The person still sees, can change, and presses **Mark done** or **Mark failed**. The toast after Send to terminal says the output comes back to the step.
- It reads SSH Terminal's handle on the terminal tab (`readBufferLines`, `subscribeOutput`, `getInputModes`, `isAtPasswordPrompt`), which the plugin SDK does not declare: every part is tested before use and never throws. Without it (a Termix that changes it, plugin API 2's frames, a page reload, another device), the box is the empty paste box it was. The screen is read once, before the command is typed, to note the prompt; the text comes only from the raw output after that (BUG-019, BUG-021), so a reflow, a full scrollback, `clear` or tmux cannot bring another run's text in. The text starts only after the command's echo: the line the shell ends on Enter must be the noted prompt's end with the command (bash 5.1+ draws a pasted command again on Enter, a long or multi-line one after moving the cursor up; that redraw is followed). When the echo is not the command (the person changed it), or cannot be followed, nothing is read and the person pastes. The reading stops at the next prompt (where the shell turns line editing on again, `ESC[?2004h`, which bash 5.1+, zsh and fish send, so a prompt that `cd` changed still ends it; or, for other shells, the prompt noted before the send at the start of a line, if it is 3 characters or more), at a cursor move to another row (`clear`, a progress display, tmux; a note says the end may be missing), at Mark done's size limit (256 K characters) or at the time limit (an hour, or the step's longer one). Lines that look like a prompt (`# ` in a config file, a progress bar ending in `% `) never end it. What the person runs after is never read. While nothing new comes, the box reads every 5 seconds, and it stops reading once the reading stopped. No reading starts when the terminal's last line does not look like a prompt (a tmux status line, a MOTD still printing). A reading stops where it is when another Send to terminal types into the same terminal or its tab closes, and ends when the run is done or failed on another device or reopened; up to 20 are kept. Tests play bash 5.2 output recorded in a terminal (a read before the echo, a changed command, `clear`, a root prompt with `cat` of a config file, a command of two lines, a pause after a progress bar, a command typed ahead after `cd`, a long command redrawn on Enter, a two-line prompt) on the real terminal library (`@xterm/xterm` 6.0.0, a dev dependency).
- A run's `outputSource` says where its pasted output came from: `pasted`, `captured` (from the terminal, as read) or `captured-edited`. `POST /runs/{id}/complete` takes it (default `pasted`; 400 for another value); a run with no pasted output has `null`, as do runs from before. The run shows "Output read from the terminal" or "…, then changed" for it; agents read it on every run, and `null` on a hidden step, since whether it printed anything is its output too (BUG-019). It is what the page reports, not proof that the text was not typed by hand. Captured text is the run's `pastedOutput`, so secret masking, checks, captures and secret captures read it as they read a paste. docs/agent-api.md has a section "Output read from the terminal", and docs/security.md says what is read and what is not (no-echo input never reaches the screen; echoed text is read like any output).
- **Mark failed** sends the text read from the terminal only if the person opened (clicked or tapped into) or changed the box; otherwise it sends no output, as in 1.4.8 (BUG-019, owner's choice 2026-11-23). A line under the buttons says so. **Mark done** is unchanged.
- New column `runs.output_source` (migration 0020), for SQLite, PostgreSQL and MySQL.

### Changed

- The latest run's Mark done box starts empty for each new run; it kept the text typed for the run before.
- The Run confirm of a sequence shows each item's checks, `stopIf`, capture patterns, `onFail: "continue"`, `interactive`, schedule and what each event checks (BUG-022 L3). The card shows capture patterns.

### Security

- From the security review of sequences, waits and events before release (BUG-022): a `log` item's `pattern` and `failPattern` run with a time limit (250 ms for all new lines of one check): a pattern that backtracks without end fails the item with `pattern too slow`, and Termix goes on. A repeated group that holds a repeat or alternatives, at any depth (`(a+)+`, `((a+))+`, `(a|aa)+`), is refused when written (H1).
- A `job`'s journal is redacted (secrets, hidden typed input) before it is shown live, stored or read by agents (H2). Every event's text is redacted the same way (L4).
- An event item that reads a hidden value hides its step from agents, as a command does (M1).
- Stored output is capped: an item's last attempt keeps its whole output (256 KB per stream), an earlier attempt the last 4 KB of each stream, an item's earlier attempts 256 KB together, and a run 8 MB (M2).
- `http` items never reach Termix's own loopback, its own addresses, unspecified, link-local or reserved addresses, in any spelling (IPv4 in decimal, octal or hex, IPv4-mapped, compatible, translated and NAT64 forms): such an address in a URL is refused when written, and a name that resolves to one fails the item (`address refused`). Only a private address that is not loopback gets core's `allowPrivateHosts` (M4). DNS rebinding through a private name stays possible: docs/security.md says what that leaves.
- **Try now** and **Skip** need the person who pressed Run, or a person who may connect to the step's host (403 `not-your-run`) (L2). A `file` item's result does not say the file's size (L1). A **Stop**, or the time limit, while `systemd-run` starts a job stops its unit too (L5).

## 1.4.8

### Fixed

- **A VM step's card no longer shows an old read.** The card read its VM only when it opened and when its own step ran, so a VM that an earlier step made or changed still showed as not found, and the button stayed off until the person found **Read again**. The card now reads the VM again when a run of any step of the runbook ends, and when the page shows again after a minute or more; one read runs at a time. **Read again** is an outline button with an icon next to the VM's state, and the card says how old the read is ("read 3 min ago"). A failed read, or a VM HAW cannot act on now, shows in a box with the time of the read, a line that an earlier step may have made or changed the VM, and **Read again**. The action button stays as it was after a failed read: pressing it asks HAW again.

## 1.4.7

### Added

- **VM steps.** A step's `vm: { host, name, action, force?, waitFor?, waitSeconds?, value? }` gives the person one button, and HAW VM Manager (1.0.3 or later, through its service `haw.vms`) does the action on that VM as the person who pressed it, with HAW's roles and the host's own limits (name pattern, protect list, ceilings). `action` is `start`, `stop`, `restart`, `show` or `console`. HAW keeps each action in its record with "via runbooks: runbook 12 step 3". An admin adds `runbooks` to HAW's **Plugins that may act for a person** first; until then, and without HAW, the step says why it cannot run.
- The step waits for `waitFor` (by default the state the action leads to: `running` for start and restart, `off` for stop; none for show; `null` for no wait), reading the VM every 2 seconds for up to `waitSeconds` (1 to 600, default 300), and fails at the limit with the last state. When HAW restarts or updates during a wait, the step says "HAW VM Manager did not answer; it may be restarting" and goes on to its time limit; Runbooks binds to HAW again only on HAW's code `bad-key`, and steps that wait at once never clear each other's key. Its run, in mode `vm`, shows each state as it changes, and ends with the VM's details as JSON and one summary line ("wyatt-pc-builder is running, 192.0.2.10"), which checks (`contains`, `notContains`, `matches`, `notMatches`) and `when` output rules read. `value: "build"` sets `{{build.state}}`, `{{build.id}}` and, when the VM has an address, `{{build.ip}}` (the first IPv4 address, else the first) and `{{build.addresses}}` for later steps.
- The card shows the host, the VM, its state now (HAW's `show`, read when the card opens, `GET /steps/{id}/vm`), what the action does and how long it waits, and "the host refuses this" for a protected VM's stop or restart and for a VM outside the host's name pattern. The button names the action: **Start VM**, **Shut down VM**, **Restart VM**, **Show VM**, **Open console**; with `force`, **Turn off VM** or **Reset VM** in red, with a question of its own (409 `force`, then `confirmForce: true`). `POST /steps/{id}/vm` keeps the usual questions: the revision, the order, the wait timer, the `when` rule and the repeat guard (the same action on the same VM in the last 24 hours; not for show and console). Two steps with the same power action on the same VM, pressed at once, do not both pass it: the second gets 409 `running` until the first run is written, and then 409 `repeat`. A host whose verbs HAW has not read yet refuses every action (409 `verbs-unknown`). A host's refusal fails the step with HAW's words; HAW's own refusals (Runbooks not allowed, the person's HAW role, a host HAW does not manage or whose `vmctl` does not offer the verb) refuse the button with 403, 404 or 409 and run nothing. **Stop** ends a wait.
- **Open console** opens the VM's console host in a Remote Desktop tab, as HAW's own tab does, and the step waits for the person's **Done** or **Failed** (`POST /steps/{id}/vm/end`). Its run keeps one summary line, not HAW's console details (the console's address and the VM's id).
- A new step kind, **VM action** (indigo, Server), with its own color setting.
- Agents: `vm` on create, add, change and amend, through REST and MCP, and in `get_runbook`. A VM step has no `hostId`, `command`, `captures`, `secretCaptures`, `stdin`, `timeoutMs` or `interactive` and cannot be an agent step (400); `force` is for stop and restart only; `host` must be one of the token's hosts and, when HAW can say, one HAW manages. `GET /vms` and the MCP tool `list_vms` answer the token's VM hosts and the VMs on one from a copy Runbooks reads from HAW, as the signed-in person and marked for an agent, when that person makes the token or saves its hosts; the copy has the time it was read and no VM state, and a token saves without it when HAW is not there or refuses. An agent request never reaches HAW (it has no acting user), and Runbooks never acts as another user: it does not ask for `users:impersonate`. Agents never act on a VM. `hideOutputFromAgents` works on a VM step, and the built agent view test has a VM case and one that changes only the state. A hidden VM step's `{{build.state}}` is one of a few words, so it is not masked in other text (nor is a Decision's option id): whether "running" came back masked would tell the state. A step whose command, checks or standard input reads such a value is hidden from agents instead, and so are the values it captures and the steps that read those. The agent API doc has a section "VM steps"; docs/security.md says what a VM step lets a person do.
- New column `steps.vm` (migration 0019), for SQLite, PostgreSQL and MySQL. The manifest declares `haw.vms` (`^1.0.0`) as an optional requirement.

### Fixed

- **Interactive steps on Windows hosts.** Windows (ConPTY) paints every row of the terminal empty before the first text, so an interactive run's output started with 39 empty lines; the output now drops empty lines before the first text, in the live output and in the stored output alike. This holds for every host's terminal output, Linux too: an interactive run on Linux no longer starts with the empty lines a program printed first. The agent API doc's "Typed input" says that under a terminal a Windows host may report exit code 0 (wyatt-pc did for `exit 7`), so such a step checks its output instead of its exit code, and that **End input** (Ctrl-D) may not end the input there. How Runbooks reads the exit code does not change: Linux hosts give real exit codes under a terminal.

## 1.4.6

### Added

- **Run or Send to terminal.** A step's `runIn` says how the person may start its command: `"either"` (the default, as before), `"terminal"` (Send to terminal only) or `"run"` (Run only), with an optional one-line `runInReason`. The step card shows only the button the step allows, with a line that says why ("Send to terminal only: it opens your browser."), and a terminal-only step's chip says "Terminal on <host>" instead of "Run on <host>". The server refuses Run on a terminal-only step with 409 `terminal-only` and Send to terminal on a Run-only step with 409 `run-only`, before it asks about the order, the wait or a repeat; the answer carries `reason`.
- `runIn` and `runInReason` work when an agent creates a runbook, adds, changes or amends a step, through REST and MCP, and show in `get_runbook`. Only a step Termix runs on a host may set them (400 otherwise), and `"terminal"` cannot have `stdin` (400). Older steps read as `"either"`. The agent API doc has a section "Run or Send to terminal".
- **Conditional steps.** A step's `when` rule says when it is needed, from earlier steps only: how a step ended (`{ "step": 8, "status": "failed" }`, also `done`, `skipped`, `ran` and `not-needed`), what its latest run printed (`{ "step": 1, "output": <any check> }`, with `{{name}}` values and secrets hidden), what a decision step chose (`{ "step": 5, "chose": "rollback" }`), or a value (`{ "value": "mode", "equals": "fast" }` or `matches`), combined with `all`, `any` and `not` (at most 4 levels and 20 rules). Steps are written as `3` or `"3a"`, as in `stdin`. A rule that names this step, a later step, a capture the step does not have, or an option a decision does not have is refused with 400. It works when an agent creates a runbook, adds, changes or amends a step, through REST and MCP.
- Runbooks works out each rule's state every time it reads the runbook (`waiting`, `met` or `not-met`) and never stores it, so reopening an earlier step changes the answer. Each step has `condition: { state, rule, reason, notNeeded }`; the reason never quotes output. A pending step that never ran and whose rule does not hold is **not needed**: it counts as ended for the order of later steps, the next step, the bar and the rail, the progress (`notNeeded`, and "2/5 done · 1 not needed"), the list's next kind and `agent-turn`. A step that ran keeps its result. A step that is not needed is not "the step before" for a wait timer: `waitAfterPreviousSeconds` counts from the last step before it that ended.
- A rule reads the author's values and what steps **before** it captured, also for `{{name}}` in an output rule, so a later step that captures the same name cannot change it. A rule that names a step an amendment replaced reads its latest replacement. An output rule on a decision step reads the chosen ids, one per line; a decision that is skipped, or reopened and not chosen again, has no output, no `value` and matches no `chose` rule. A step a rule names cannot be removed (409 `when`) or moved after the rule (400). A change to a step's `captures`, `decision` or `interactive`, and an amendment that replaces a step, check again every rule that reads the step and answer 409 `when` when one no longer fits.
- **A rule never reads hidden output.** Every rule, whoever wrote it, is worked out on what the agent view shows: a hidden step's output and captures read `[hidden by owner]`, a hidden value is masked in other steps' output and captures, and `{{name}}` is filled with the masked value. So a rule's state, `nextStepId`, the progress, `agent-turn` and an agent's 409s are the same whatever the hidden values are. To branch on hidden output, give the hidden step a check and the later step a status rule; on the page, a rule that reads hidden output says "This rule can't see hidden output". An agent's rule that reads a hidden step's output, a value such a step captures, or such a value as `{{name}}` is refused with 400 as an early error.
- Rules are cheap to read. What a pattern said of a finished run or a value is kept for the server's life (1000 answers for each of the 50 runbooks read last), so a page load or a list poll tests no pattern twice. The patterns of one read, or of one list of runbooks, share a limit of 500 ms; a rule whose pattern that limit stopped is `waiting` ("not worked out yet") until a later read, and no `agent-turn` is sent while the turn is not known.
- On the page, a step that is not needed is one grey line in its place, "3 · Way back — not needed: step 1 is done and step 2 is done"; a click opens it. A step whose rule still waits says "Only if step 1 failed or step 2 failed". **Hide not needed** leaves them out of the cards, the rail and the bar, and the browser remembers it.
- A person can still start a step that is not needed: Run, Send to terminal, Make it or Save and Done or Failed answer 409 `not-needed` with the rule and the reason, the page asks **Run anyway?**, and a start after a yes (`conditionAnyway: true`) is in the audit log, written only once every other question passed. An agent cannot complete its own step when it is not needed (409 `not-needed`). The agent API doc has a section "Conditional steps", and its events section says how `agent-turn` treats a step that is not needed.
- **Decision steps.** A step with `decision: { options, multiple?, min?, max?, value? }` lets the person choose from 2 to 10 options the author wrote (`id`, one-line `label`, optional short Markdown `description`), with radio cards or, with `multiple`, check boxes from `min` to `max`. There is no free text. **Confirm** (`POST /steps/{id}/decide`) ends the step done with a run in mode `decision` whose output is the chosen ids, one per line, and sets `value`, when given, to the ids joined with commas. The card then says "You chose: Go back to the old release", by whom and when. A decision step has no host, command, checks, captures, stdin or wait timer, cannot be hidden from agents (400; the page offers no Hide on it), and only a person decides (`owner: "agent"` is refused).
- **Reopen** on a decision lets the person choose again. When steps that read it already ran, the page names them first ("Choose again?"); they stay as history, and steps that have not run follow the new choice (`decisionRan` on the step).
- The agent view shows `decision` and `choice`; `step-done` carries "chose <ids>" as its note. A new step kind, **Decide** (amber, Split), with its own color setting. The agent API doc has a section "Decision steps".
- **Typed input.** While a Run runs, the person who started it can type into the command from the runbook page: a line under the live output, "Type into the command", with **Send** (Enter), **End input** and an eye to hide what they type. It shows on every Run without `stdin` and shows the time left of the step's limit. It lights up and starts hidden when the last line of the output looks like a prompt for a password, passphrase, token or PIN. Another person sees who can type instead. On a phone, Send and End input wrap under the field.
- `POST /runs/{id}/input` with `{ text, hidden?, end? }` writes to the command's standard input. Only the person who started the run (403 `not-your-run`); never a Termix API key or an agent. 409 `not-running`, `stdin-source` (the run got `stdin`) and `input-closed` (input ended); at most 4 KB at once (400 `too-long`). End input is EOF, or Ctrl-D for an interactive step: twice in mid-line, so the line goes to the command as typed, without a line end added. On an interactive step, Send ends the line with CR, as a terminal's Enter does (PowerShell's `Read-Host` under Windows OpenSSH may not take LF), and a line sent with LF gets CR; other Runs keep LF. Ctrl-D is the Linux and Unix end of input and may not end input on a Windows host.
- What the person types is never stored or logged. The run keeps `inputs: [{ at, chars, hidden, ended }]`, the audit line `runbooks_step_input` says "input sent: 14 characters, hidden", and agents see only `inputCount`. How many characters were typed (`chars`) shows only to the person who typed; others get `null`. A hidden text of 4 characters or more is replaced with `[secret:typed]` in the live output, the stored output and what the checks read; on an interactive step, so is its copy as the terminal shows it, with control characters taken out.
- **Interactive steps.** `interactive: true` makes Run open a terminal (pty) for the command, so `sudo`, `ssh` and `ansible --ask-become-pass` can ask for a password. Its stdout and stderr come as one stream; line ends, colour codes and title codes are taken out before the output is shown, kept or checked. It cannot have `stdin`, `secretCaptures`, a check or an output rule on `stream: "stderr"` or `runIn: "terminal"` (400), and only a step Termix runs on a host may set it. The step's chip says "Interactive". It works through REST and MCP and shows in `get_runbook`. The agent API doc has a section "Typed input".
- The Run confirm shows each capture's and secret capture's pattern under the checks, so the person sees all that reads the output before it runs.
- New columns, added for SQLite, PostgreSQL and MySQL: `run_in` and `run_in_reason` (migration 0014), `when_json` (0015), `decision` (0016), `steps.interactive` and `runs.inputs_json` (0017), and `runs.error_parts_json` (0018). Steps and runs from before read as they did.

### Changed

- **The agent view is built, not masked.** Nothing an agent reads depends on a hidden value: a test builds each of 14 runbooks twice, with two hidden values, and compares all that agents read through REST, MCP, events, the list and webhooks. A run's `command` and its check results' words are filled from the step with the values agents saw when it ran, so a literal an agent wrote stays as written. An agent's own output and command, and a decision's choice and value, are never masked. Agents see a visible step's captured value masked when it holds a hidden value, in its run and in `effectiveValues`.
- An agent step's checks are tested with the values agents see, and a check there that uses a hidden step's value is refused (400 on create, add, change and amend). A step whose `stdin` is a hidden step's output or a hidden value counts as hidden. A hidden step that ended done shows each capture it declares as `[hidden by owner]`, matched or not, also in a later step's `missing`; it shows `truncated: false`, no `lastOutputAt`, and a failed check on it says only that it failed. A hidden step's run, and a run that read a secret, show agents no `stdin.bytes`.
- A run's `error` for agents is built from its parts. A hidden step's failed run says `[hidden by owner]` and its run that ended done says nothing, so agents do not learn that a capture pattern took too long on the hidden output, or which secret capture found no match. On a visible step only Termix's own words are masked: a capture or secret name that equals a hidden value stays as written. A run from before 1.4.6 keeps its masked text.
- docs/security.md says what stays possible: a visible step that a person runs can print a hidden value in a changed form, or one shorter than four characters; and a hidden step still shows agents its status, exit code, check results, run time and whether its secret captures matched.
- Live output that hides secrets holds back only an end of the output that a hidden value starts with. It held back the last characters (as many as the longest value, less one) of each stream before, so a prompt such as "Password: " showed only when more output came. When one value holds another, it holds back from where the longer one may start, so no part of it shows.

### Fixed

- Checks fill `{{name}}` values, with the same values as the command (the author's, then captures). A check `contains "registry:5443/app:{{ver}}@sha256:"` looked for the text `{{ver}}` and always failed. `text` in `contains` and `notContains` and `equals` in a `value` check get the value as it is; a pattern (`matches`, `notMatches`, `matches` in a `value` check) gets it as literal text, escaped, so a value `1.2.3` matches only `1.2.3`. The step card and the Run confirm show the checks filled in (`resolvedChecks` on each step), and the run's results name the filled text.
- A check whose value is not set stops the step, as a command's does: the step's `missing` names it, and Run, Send to terminal, Mark done, Done on a step run outside Termix and an agent's `complete_step` with `done` answer 409 `missing-values`. Mark done and `complete_step` test the checks with the values the runbook has at that time.
- When a check uses a value, the hash the person approves (`commandHash`) covers the checks with their values, so a value that changes between the Run confirm and the run answers 409 `stale`. The run keeps the command's own hash, so "the same command ran on this host" still means the same command, whatever its checks.
- An agent never sees a value from a step hidden from agents in a check result: the result's label and detail are built from the step's check filled with `[hidden by owner]` in its place, also where a pattern holds the value escaped.
- Captures read the output with its secrets hidden, as checks do: a capture took part of a secret from the output before.
- An agent's create or add-steps that is refused stores nothing. Every step is checked before the first is stored, through REST and MCP. Before, a bad `stdin` in a later step answered 400 but left the new runbook, or the steps before the bad one, in the store.
- The agent API doc ("Checks", "Values") and the MCP tool help say that checks take values.

## 1.4.5

### Fixed

- The MCP tool schemas told agents a library secret path the server refuses (`mine/a/b/c/d/e`, or one with an empty part). Their library, app field and name patterns now come from the regular expressions the server checks with, and a test keeps them equal.
- The agent API refuses a body that is not an object with 400 "body must be an object" when it creates or changes a runbook, adds steps or reorders them. An array was taken as an empty body before, and adding or reordering steps with no body said only that steps or stepIds were missing.
- The wait timer of a Make a secret or Ask for a secret step had no test. A test now checks that an early Make it gets the 409 `wait` answer, and that `waitAnyway` makes the secret.
- Copy in the boxes that show a new agent token or the notification signing secret once says "Copied" after a copy, as every other Copy button does.
- A refused **Mark done** with pasted output, or a refused note save, reads the runbook again, as a refused **Stop** already did, so the page does not show a step that changed meanwhile.
- The agent tokens page shows the server's error text only when it is text, and its general message otherwise, instead of turning any error value into text.
- "Stored until" on a secret step uses the same time format as the rest of the page; a value that is not a date shows as it was sent instead of "Invalid Date".

### Changed

- The release and CI workflows follow the current Termix plugin template: write permissions only on the release job, only the two secrets it uses (`TERMIX_PAT`, `TERMIX_PLUGIN_SIGNING_KEY`) instead of every secret, and no `overwrite` mode. Dependabot updates npm packages (not the plugin SDK) and the pinned actions weekly.
- The frontend tests share `tests/frontend/helpers.tsx`: the rendered app, typed builders for what the server sends (`makeSummary`, `makeStep`, `clickStep`, `makeRun`, `makeRunbook`), a fake of the routes (`fakeApi`), `openRunbook`, `card` and `flush`. Their fixtures now match the server: a wait names the previous step's `label`, the fake `GET /runbooks` sends the list fields only, and `GET /colors` sends no colors.
- The backend tests share `useTestServer`, `setupRunbook` and `execResult` from `tests/backend/helpers.ts`, instead of a copy of each in every file.
- The tests of `src/shared` code (values in text, SSH hosts, step numbers) moved to `tests/backend/shared/`.
- `{{name}}` in a command is filled by `fillPlain` in `src/shared/fill.ts`, the filler of a step's `where`, instead of a copy in `src/backend/values.ts`. A new test pins the resolved text and hash of a set of commands, and they did not change. The agent view's `missing` comes from the same fill instead of a second scan of the command.
- The rules on names live in `src/shared/names.ts`: the value and secret name (`NAME`, which was `VALUE_NAME` and `SECRET_NAME`), `{{name}}` (`PLACEHOLDER`), `MAX_SECRET_NAME`, `LIBRARY_REF`, `secretNameProblem`, `regexProblem` (the check on a capture, check or ask pattern) and `isOneLine`. The server's checks, the MCP schemas and the page's store line use them instead of their own copies; every error message is the same.
- A step's `body`, `expect` and `where` are filled by one function, `fillStepText` in `src/shared/fill.ts`: the server's `resolvedBody`, `resolvedExpect`, `resolvedWhere` and `textMissing` come from it, and the page uses it with its "not set yet" marker instead of its own copy. The API sends the same fields as before.
- What the person routes send is typed once, in `src/shared/api.ts`: runbooks, steps, runs, waits, inputs, secret states, amendments, progress, tokens and the 409 answers the page asks about (`ConflictBody`). The server's view builders (`personView`, `runbookSummary`, `amendmentView`, `progress`, `runSummary`, the runbook list) return these types, and `src/frontend/api-types.ts` re-exports them instead of a hand copy, so the server and the page type-check against one definition. Fields the server always sends are required, and the page no longer falls back from `agentLabel` to `createdBy` or from a step's `label` to its position. `Translate` has one definition.
- Small rules have one definition each. The page numbers steps and matches a step's secrets with `stepLabel` and `stepRef` from `src/shared/steps.ts`, as the server does. `isAgentStep` and `isOutsideStep` there tell the step kinds, the step card, the person view and the routes which steps Termix never runs. `MAX_SENT_NOTE` lives in `src/shared/limits.ts`, and `secretLabel` (the name of the secret a step's input reads) in `src/shared/names.ts`.
- One module (`gates.ts`) decides whether a step may be acted on: an agent step, a closed runbook, a replaced step, a stale page, missing values, the order and the wait timer. Run, Send to terminal, Done and Failed, secret steps and an agent's completion all use it, each asking in its own order. Send to terminal no longer asks about an agent step twice.
- `events.endStep` ends a step everywhere, including the sweep at start-up. `judgeOutput` finds secrets, hides them, takes captures and only then runs checks, so checks still never see a secret.
- `insertRun` fills in the fields that an unfinished or hand-ended run does not have. `events.changeRunbook`, `secrets.read`, `storedRun`, the audit helpers and one `APP_STORE_NEEDS` replace copies that were in two or three places.
- `http.ts` (wrap, idParam, body, requireSignedIn, refuseApiKey) and `parse.ts` (InputError, strictObject, optionalText, parseOutcome) are shared by the person, agent and admin routes. Each keeps its own wording.
- The store reads rows by id, nullable columns, query conditions and JSON patches through one helper each.
- The page's text helpers (times, durations, sizes, waits, the input source, the host label, the run summary) live in `format.ts`, and its clocks (`useTick`, `useFetchedAt`, `useWaitRemaining`, `usePolling`) in `timers.ts`.
- Run, Send to terminal and Make it or Save share one handler for the repeat, wait, order and stale answers, and every step and runbook action posts through `postRunbook` or `postThenLoad`. The in-pane prompts use `usePromptRequest` and `usePaneEscape`, and finding or opening a terminal is `openSessionFor` in `terminal.ts`.
- Shared screen pieces live in `ui.tsx`: `SectionLabel`, `CodeBlock`, `CommandBlock`, `OutcomeButtons`, `PasteFirstHint`, `ShownOnce`, `RunbookStatusBadge`, `runbookMeta` and `LoadError`.
- A step's kind, marks, color and state are worked out once per render, and the cards, the rail and the bar all use that one result.
- New tests pin the refusals of every route and the 200-step limit, `judgeOutput`, the page's order and stale answers, and Skip, Reopen, Hide, Note and the runbook status buttons.
- The code is in one folder per feature (`core`, `runbooks`, `values`, `running`, `checks`, `secrets`, `kinds`, `agents` on the server; `ui`, `runbooks`, `steps`, `running`, `secrets`, `kinds`, `nav`, `agents` on the page), and the large files are split: `service.ts`, the store, the MCP server, the person routes (one kit with the one set of running steps), the agent operations, the step card and the Runbooks tab. The routes, their guards and their order, the MCP tools, settings, permissions and tables are the same; `dist/openapi.json` lists the same paths in a new order. Bar items are registered in `src/frontend/nav/bar-items.tsx`.
- Dead code is gone: `store.getEvent`, the server's re-export of `describeCheck`, two unread terminal session fields, and the `export` on constants and functions that only their own file uses.

## 1.4.4

### Added

- A bar under the open runbook names the next step: its number of the total, how many are done, its title and its kind. **Go to step** puts that step in the middle of the view and moves the focus to it. The key **N** does the same while the focus is in the runbook, never while you type in a field, and never in a terminal. When the step is already on screen, the bar says "On screen" and the button goes quiet. When the next step failed, it says "Failed" in red. With every step done, or the runbook closed, it says so, and **Go to top** goes back to the runbook's own buttons.
- A rail of steps on the right edge of the runbook. It shows only the steps near the part of the runbook on screen, at most 11, so a runbook of 80 steps stays readable. Each step is a dot drawn like its card: the next step big and glowing, pending steps a ring, done ones a dimmed dot, failed ones red, replaced and skipped ones grey. A box marks the steps on screen, and counts above and below say how many steps the rail leaves out (click one to move by a window). When the next step is outside the window, its number stays pinned at the rail's edge. Hover or focus on a dot to see its number and title, and click it to go there.
- In a narrow pane (under 560 px, as on a phone) the rail hides, and the bar shows a progress strip with the next step and the steps on screen.
- The bar's contents come from one registry, `src/frontend/bar-items.tsx`. A new button is one entry (`registerBarItem` with an id, an order, a label and an onClick, plus an optional icon, key and `when`); anything else is a custom entry that renders itself. The bar draws every entry from it, and the keys of its buttons work from it, so Go to step and N are entries like any other. The README's "Adding a button to the bar" shows how.

### Changed

- A runbook scrolls in its own area between the panel's header and the new bar, beside the rail. Step cards can take the focus (`tabIndex=-1`), so the bar and the key can move it there.

## 1.4.3

### Fixed

- `{{name}}` values fill a step's text, not only its command. `body`, `expect` and `where` showed the bare name, so a click step that said "find `{{ts_ip}}` in the admin console" gave the person no address. They now get the same values as the command (the author's, then captures), on the server, as `resolvedBody`, `resolvedExpect` and `resolvedWhere` (null when the step has no `where`), with `textMissing` for names that have no value yet. The person view, the agent API and MCP `get_runbook` return them next to the written text. In an agent's view, a value from a step hidden from agents shows as `[hidden by owner]`, as in `effectiveValues`.
- A value is never Markdown. Outside code, its Markdown characters are escaped with a backslash, its line breaks become spaces, and a bare address in it (`://`, `www.`, `@`) gets an empty HTML comment that the page drops, so a value cannot add a link, an image, a heading, emphasis or HTML. Inside a code span or a code block it goes in as it is: a value with backticks gets a longer code span, and a value with a fence line gets a longer fence. In the author's link destination (`[text]({{url}})`) and autolink (`<https://{{host}}/>`) it makes the link the author wrote. `where` is plain text, filled as it is.
- A value not set yet shows as "(value ts_ip: not set yet)", and the step's "Values missing" line names it. It does not stop the step: a click step can still be marked done or failed, and a command runs when the command's own values are set, as before.
- A Copy button on a code block in `body` or `expect` copies the filled-in text.

## 1.4.2

### Added

- **Make a secret** steps. A step with `generate: { name, format, length, store }` makes a new random value on the server when a person clicks **Make it**: `alnum` (letters and digits, the default, 16 to 128, default 32), `hex` (16 to 128, default 64), `base64url` (16 to 128, default 43), `words` (4 to 12 words of the EFF long word list joined by `-`, default 6) or `pin` (4 to 12 digits, default 6). Each character or word is picked with `crypto.randomInt`, so there is no modulo bias. The step says "Make secret <name>: 32 letters and digits" and where the value goes.
- **Ask for a secret** steps. A step with `ask: { name, label, pattern?, store }` takes a value the person types or pastes once, such as a token another site shows, in a field that shows it while it is typed with **Hide** (as in OpenBao Secrets 1.0.2), then **Save**. The value is trimmed and must match `pattern` whole (checked with a time limit); a refusal never repeats it.
- Where the value goes, `store`: `"runbook"` (the default: the runbook's own secrets, as captured ones, for 7 days and deleted when the runbook ends), `{ library: "mine/<path>" | "shared/<path>", expires?: <days, 1 to 30> }` (a new secret in the OpenBao Secrets library, never replacing one: 409 `exists`), or `{ app: "<app>/<host>", field }` (a new field through OpenBao Secrets 1.0.5's `createAppField`, for app paths its admin allows; 409 `app-store-off`, `app-not-allowed` or `exists` when it refuses).
- The value never reaches the browser, an agent, an event, a notification, the audit log or any output. The run (`mode: "secret"`) says "Made secret <name>" or "Saved secret <name>" with `secrets.made` (`name`, `how`, `store`, `where`, `expiresAt`). Later steps read it with `stdin: { from: "secret", name }` (or the library form), and every later output of the runbook shows `[secret:<name>]` instead of it, also in steps that do not read it.
- By hand: when OpenBao Secrets is not installed or not connected, or an app path store meets an OpenBao Secrets without `createAppField`, the step shows **Do it by hand**: for Make a secret the format and length to make in a password manager, then the KV engine, path and field to save it at in OpenBao or Vault (each with Copy), and **Done** and **Failed**. A later step that reads the secret says where to get it.
- `POST /plugin-api/runbooks/steps/{id}/secret` (`{ revision, value?, confirmRepeat?, outOfOrder?, waitAnyway? }`), a person only, asks about a repeat, the order and a wait as Run does. Agents can set `generate` and `ask` (REST, MCP, amendments) but never make, save or complete such a step; `owner: "agent"`, a command, a host, `where`, `stdin`, captures, secret captures and checks are refused on it (400), as are bad formats, lengths, names, labels, patterns and stores.
- Two step kinds in the registry: **Make a secret** (fuchsia, Dices) and **Ask for a secret** (teal, Clipboard paste), with their own color settings.
- The EFF long word list (CC BY 3.0 US), credited in NOTICE and the README.

### Changed

- A step that reads a secret by name may read one an earlier step made or asked for with store `"runbook"`. Reading a library or app store secret by name is refused with a hint to use the library form.

## 1.4.1

### Fixed

- Checks test the output with its secrets hidden, the same text Runbooks keeps and shows. Before, they read the raw output: a check for `token: [secret:api_token]` failed, and a check that named part of a secret's value passed or failed on its characters, so an agent could learn the secret one guess at a time. Captured values that a check reads are hidden the same way. This holds for Run, Send to terminal with Mark done, steps run outside Termix and agent steps.
- **Done** on a step run outside Termix needs pasted output when the step has checks: the button is off with "Paste the output first: at least one line.", as Mark done on a terminal run is, and the server refuses it with 400. **Failed** needs nothing. The hint also shows as text under the buttons, for phones.

### Added

- Step kinds. Each step shows who does it and how, read from the fields it already has: **Run here** (a command and a host; green, Play, "Run on <host>"), **Lead's step** (an agent step; blue, Bot, "<agent>'s step"), **Outside Termix** (a command and `where`; amber, External link, "Run outside Termix"), **In an app** (no command; violet, Mouse pointer, "Do it yourself") and **Finish** (the last step, with no command, whose title starts with "Finish"; neutral, Flag). The chips **Secret** (it captures or reads a secret) and **Wait** (it has a wait timer) go on any kind.
- The current step has a 2 px border and a soft glow in its kind's color. Pending steps have a stripe in their kind's color, dimmed once done; failed steps a red stripe, whatever their kind; replaced and skipped steps a grey one. The runbook list shows the next step's kind as a dot, an icon and its name (`nextKind` in `GET /runbooks`).
- Step colors. Admins set one color per kind for everyone, and each person can set their own, which win (setting `stepColors` in both scopes, `#rgb` or `#rrggbb` only, anything else refused on save). `GET /colors` answers the colors a person sees. Empty keeps the built-in color, which suits light and dark themes. Failed stays red.
- Kinds and marks are one registry, `src/shared/step-kinds.ts`: a new kind is one entry. See "Adding a step kind" in the README.

## 1.4.0

This update asks the admin to agree to two new capabilities: `network:outbound`, to send agent notifications to the webhook an admin sets, and `secrets:own`, to keep the webhook's signing secret sealed with Termix's installation key. Runbooks sends nothing until an admin turns notifications on.

### Added

- A runbook's owner. Agents set `owner: { task, agent, label }` on a runbook (create, `PATCH`, `create_runbook`, `update_runbook`): a task id (up to 64 characters), an address of the agent's session that a notification receiver understands (up to 200), and a label for the person (up to 80). The person sees "Agent: <label or token name> · task <task>" under the title.
- Agent steps. A step with `owner: "agent"` is work the agent does itself. The person sees "Waiting for the agent" with the agent's label and can only Skip or Reopen it; Run, Send to terminal and Done are refused with 409 `agent-step`. Its command, if any, is shown as "What the agent will run" and needs no host. Captures, secret captures, standard input, wait timers and `exitCode` checks are refused on it (400).
- `POST /agent/steps/{id}/complete` (MCP `complete_step`): `{ outcome: "done" | "failed", note?, output? }` (note up to 2000 characters, output up to 64 KB). Only for an agent step, once every earlier step ended; refused with 403 `person-step`, 409 `order`, 409 `ended` and 409 `closed`. It records a run in mode `agent` with the token's name, the note and the output, which the step's checks test. Audited.
- Events: `agent-turn` (an agent step became the next step), `step-failed` (with `reason` `exit`, `check`, `stopped`, `interrupted`, `secret` or `manual`), `runbook-done` (`done` or `abandoned`), `sent` and `step-done` (only when the runbook's `notify` lists it). `GET /agent/runbooks/{id}` lists the latest 100 as `events`; `GET /agent/events?since=<id>&limit=<n>` (MCP `list_events`) pages through all of the token's.
- `notify` on a runbook: the event types the webhook delivers for it, default `agent-turn`, `step-failed`, `runbook-done`, `sent`.
- Agent notifications, off by default. Admin settings **Notify agents**, **Webhook address** (https only; http is refused) and **CA certificate (PEM)**, and a section with **Make a new signing secret** (32 random bytes, shown once, sealed) and **Test**. Each wanted event is POSTed once as JSON with ids and labels only (never output, a command or a note's text), with `X-Runbooks-Event` and `X-Runbooks-Signature: t=<unix>,v1=<HMAC-SHA256 of "<t>.<body>">`. Retries after 1, 5, 30 and 120 minutes, then it is given up. See [docs/notifications.md](docs/notifications.md), with a receiver that checks the signature.
- Amendments. `POST /agent/steps/{id}/amend` (MCP `amend_step`): `{ kind: "replace" | "substep", reason, step }`. A fixed version (`replace`) of a step that did not end done, or an extra step (`substep`) after a step in any state, goes right after it as **3a**, **3b**: the new step keeps the step's position with a letter (`suffix`), and later steps keep their numbers. A replaced step gets status `replaced`, folds to "Replaced by 3a" with its runs, counts as ended and does not run, take a mark or a skip. The new step says "Amended by <token name>: <reason>" (reason up to 500 characters), and a fixed version shows the old command struck through. An amendment can be amended. Refused with 409 `closed`, `running`, `done` (replace on a done step) and `replaced`, and checked like a new step. A step's output hidden from agents stays hidden in its fixed version. Steps have `label`, `suffix`, `amendment` and `replacedBy`; the runbook list says "amended" while an amendment has not run (`amendedPending`).
- Steps run outside Termix. A person step may have `command` and `where` (up to 80 characters, such as "Windows PC, PowerShell as admin") and no `hostId`. It shows "Run outside Termix: <where>", the resolved command and Copy (off while a value is missing), and no Run or Send to terminal (409 `outside`). The person pastes the output and marks it Done or Failed (`POST /steps/{id}/manual` with `output` and `revision`); checks and captures read the pasted output, and the run has `mode: "outside"`. `where` without a command, with a host, `stdin`, `secretCaptures` or `exitCode` checks is refused (400). Agent API, MCP and amendments take `where`.
- A Copy button on every fenced code block in a step's text and its "You should see" text.
- `stdin` names an amendment as `"3a"`; numbers still name steps.
- Event `amended` (reason `replace` or `substep`, `stepId` the new step), delivered only when `notify` lists it. Events and webhook requests carry `stepLabel` besides `stepPosition`.
- **Send to agent** on every step when notifications are on and the runbook has an owner: "Send step N to <agent>?" with an optional note of up to 500 characters. It records a `sent` event, always delivered, says "Sent to <agent>", and shows in the step's history.

### Changed

- `POST /agent/steps/{id}/complete` now exists: for a person's step it answers 403 instead of 404.
- A step with a command and no host is refused with "a step with a command needs a hostId, or where for a command the person runs outside Termix".
- Reopen of a replaced step works only when its fixed version was skipped and never ran; otherwise 409 `replaced`.
- With amendments, `position` in add steps and `reorder` count steps, not amendments: an amendment moves with its step. A step with amendments, and a fixed version, cannot be removed.
- An order refusal's `blocking` and a wait's `previous` also carry the step's `label`.

## 1.2.0

### Added

- Standard input for a step. Agents set `stdin` on a step: the standard output or standard error of an earlier step's latest finished run (`{ "from": "step", "step": 2, "stream": "stdout" }`, with `allowFailed` to take a failed run's output), a value (`{ "from": "value", "name": "build_id" }`, with one newline), or a secret (`{ "from": "secret", "name": "api_token" }` captured earlier in the runbook, or `{ "from": "secret", "library": "shared/<name>" }` and `mine/<name>` from the OpenBao Secrets library, read as the person who runs it). Run writes it to the command's standard input and ends it; at most 256 KB. The step and the Run confirm say where it comes from ("Standard input: output of step 3 (stdout, 1.2 KB)"), with the first 200 characters of a step or value input and never a secret. The approved hash covers the source. Send to terminal is off for such a step. A Run is refused with 409 `stdin-missing` while the input is not there yet.
- Secret captures. Agents set `secretCaptures` on a step (at most 10, the same pattern rules as captures). When its run, or a terminal Mark done, ends done, each match is stored in OpenBao through the OpenBao Secrets plugin, in Runbooks' own area, for 7 days; a pattern that matches nothing fails the step with "secret <name>: no match". A later step reads it as standard input. Secrets never appear in commands.
- Secret values a step captures or reads are replaced by `[secret:<name>]` in its standard output, standard error, pasted output and captured values before anything is stored or shown, also when a value is split across two pieces of live output. The output of a step that captures a secret shows when its run ends.
- A runbook's secrets are deleted when a person marks it done or abandoned, or on the next read by a person after an agent closed it; the rest expire after 7 days.
- Agents read secrets as `{ name, step, set, expiresAt }` on the runbook, and each run's `stdin` (source and size) and `secrets` (names read and stored), in the agent API and MCP. The MCP tools explain `stdin` and `secretCaptures` with an example.
- The OpenBao Secrets service (`openbao-secrets.store` `^1.0.0`) is an optional requirement. Without it, steps that use secrets are refused with "Install and connect the OpenBao Secrets plugin to use secrets"; people who run them need its Use secrets permission.
- Done and Failed buttons for a step with no command, the size of Run. A click records a run in mode `manual` with who, when, the outcome and the step's note; agents see it like other runs.
- Runs keep `startedEarlySeconds` when a person started before the step's wait timer ended; the run history shows "started 36 s early" and agents see the field.

### Changed

- Skip is a separate small button on every pending step, always labelled Skip. "Mark read" is gone: use Done.
- Mark done on a terminal run needs at least one line of pasted output; the server refuses an empty paste with 400.
- An early start on a wait timer asks one question, "The wait is not over: m:ss left (reason)", with the command, Cancel focused and Start anyway as a warning, instead of a Run confirm and then a second question.

## 1.1.0

### Added

- Live output. Run answers at once and the command goes on in the background. While it runs, the step shows its standard output and standard error as they arrive, how long it has run, and how long since it last printed anything, which turns to a warning after 30 seconds without output. The page reads it every second while a command of the open runbook runs.
- Stop on a running step, after a confirm. It sends the command a TERM signal where the server takes one and closes its session; the run ends failed with "stopped by" and the person, and is audited. Agents and Termix API keys cannot stop a run.
- Agents read a running run's output so far: `running: true`, `stdout` and `stderr` up to now, and `lastOutputAt`, in the agent API and MCP `get_runbook`. Hidden steps still read `[hidden by owner]`.
- Checks on a step's output. Agents set `checks` on a step: `exitCode`, `contains` and `notContains`, `matches` and `notMatches` (on stdout, stderr or either), and `value` (a value the step captures). Runbooks tests them when a run ends, and on the pasted output when a terminal run is marked done. A failed check marks the step failed even on exit code 0; the step lists its checks with a tick or a cross and a reason, and the Run confirm shows them. Runs carry the results as `checks` in the agent API and MCP.
- An optional exit code box next to Mark done for a terminal run.
- Wait timers. Agents set `waitAfterPreviousSeconds` (1 to 86400) and an optional `waitReason` on a step. Once the step before it ends, the step counts down ("Wait 1:42 before you start") and Run and Send to terminal look not-yet; starting before the end asks "Start anyway?" and is audited. The server refuses an early start with 409 `wait` until confirmed. Agents read `waitUntil` on a step while its timer runs.
- Output of a running command is saved every 2 seconds. A run that was running when Termix restarted ends failed with "interrupted: Termix restarted while it ran" and keeps the output saved so far.

### Fixed

- A character split across two pieces of command output (such as an accented letter or a box-drawing line) no longer shows as broken characters.

## 1.0.1

### Added

- Links that open a runbook: `<Termix address>/?view=runbook&id=<id>` opens the Runbooks tab on that runbook, after a sign-in when the person was signed out. Every runbook in the agent API and MCP answers carries its `openPath`, and the MCP tools tell agents to give the person that link.

### Fixed

- Send to terminal takes one click. With no terminal open to the step's host, it opens one, waits for it to connect and types the command in, instead of only opening it. The "Send to ...?" question is gone: the command is typed without Enter, so nothing runs until you press Enter there. The repeat and order questions stay.
- Send to terminal finds an open terminal when the terminal and Termix give the host id in different forms (text or number), prefers the one on screen, and brings it to the front.
- When a new terminal does not connect within 30 seconds, no run is recorded and Runbooks says to copy the command instead.
- Remote desktop hosts (RDP, VNC, consoles) are no longer offered for agent tokens. Runbooks runs and types commands over SSH only, so token hosts, agent steps, Run and Send to terminal now refuse a host that does not take SSH.
- A 1.0.0 token that lists a remote desktop host stops offering it to agents once someone with Manage Runbooks tokens opens Agent tokens.

## 1.0.0

### Added

- Runbooks, steps, runs and agent tokens, with migrations for SQLite, PostgreSQL and MySQL
- An agent API under /plugin-api/runbooks/agent/ and an MCP endpoint, both behind Runbooks tokens; agents propose and read, never run
- Agent tokens limited to the hosts chosen for each token
- Runs over SSH or through an open terminal, with checks for a changed step, step order, repeats and a stored host key
- Values with {{name}} placeholders, filled by the author or captured from output
- Output hidden from agents per step
- A Runbooks tab with the runbook list, step cards, run history, notes and token management
