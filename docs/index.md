# Runbooks

Runbooks lets an AI agent write a runbook for your servers and lets you run it, one approved command at a time. The agent proposes steps, each with a host and a command. You read every step in Termix, see the exact command and the host it runs on, and run it. The output is kept on the step, so nobody runs the same command twice by accident, and the agent reads the results back to plan what comes next.

The agent can never run anything. It only proposes and reads.

## Turn it on

1. Install the plugin and grant its capabilities. Termix lists them on install; [Security](security.md) says why each one is needed.
2. Give the people who run runbooks the **Use Runbooks** permission. Admins have it by default.
3. Give the people who make agent tokens the **Manage Runbooks tokens** permission. Admins have it by default.
4. Open **Runbooks** from the sidebar, press **Agent tokens**, and make a token for your agent. Tick the hosts it may propose commands for. Only SSH hosts are listed: a remote desktop host (RDP, VNC, a console) cannot run a command. The token is shown once: copy it into your agent's secret store.
5. Point the agent at the API or the MCP endpoint. See [Agent API and MCP](agent-api.md).
6. Optional, for secrets: install the OpenBao Secrets plugin and connect it to OpenBao. Give the people who run steps that use secrets its **Use secrets** permission. Without it, everything else works and steps that use secrets are refused. See [Secrets](#secrets).
7. Optional, for agents that should hear about events: an admin turns on **Notify agents** in the plugin's settings, with a webhook address and a signing secret. See [Agent notifications](notifications.md).

## Run a runbook

Open **Runbooks** from the sidebar. Open runbooks come first, with their progress, their author and the kind of their next step (a colored dot, an icon and a name).

### Sections and folders

The list has three sections, **Open**, **Done** and **Abandoned**, each with its count (1.4.10). Open starts expanded; Done and Abandoned start collapsed. Inside each section, runbooks are grouped by folder, A to Z, with **No folder** last; each folder shows how many of the section's runbooks are in it. Press a section or a folder (or focus it and press Enter or Space) to collapse or expand it. Termix keeps your choices for you, on the server, so they follow you to another browser; other people keep their own.

- **Search.** Type in the box above the list to keep only the runbooks whose title has every word you typed. Sections and folders with a match open while you search, and your saved choices come back when you clear the box (Esc).
- **Move to folder.** Hover a runbook (or focus it; on a touch screen it is always there) and press the folder button, or press **Move to folder** on the runbook's page. Pick a folder, type a new name, or press **No folder**. A folder name is one level: up to 60 characters, no `/`. A name that is an existing folder in other letters joins it. A done or abandoned runbook moves without reopening.
- **Rename a folder.** Hover a folder and press its pencil button. Every runbook in it moves to the new name, in all three sections. A name that is another folder in other letters merges the two.
- A folder exists only while a runbook is in it. Agents usually set it when they make a runbook, from their task's board; you can always move it. Moves and renames are in Termix's audit log.

An agent can also give you a link to a runbook, like `https://<your Termix address>/?view=runbook&id=12`. On Termix 26.12.1 or later it opens the Termix app in the same browser tab, after you sign in if you were signed out, with the Runbooks tab on that runbook (1.4.21). A link to a runbook that does not exist, or that you may not see, opens the list and says so.

On Termix 26.12.0, and in the Termix desktop app, the link opens a full-screen page instead. The page shows the runbook's number and title, and one large **Open in Termix** button, which opens Termix in a new browser tab with the Runbooks tab on that runbook. Do the steps there: Send to terminal needs the app (1.4.19). The page shows no steps.

A runbook shows its summary, its values and its steps in order. Each step shows its kind, so you see at a glance who does it and how (1.4.1):

| Kind           | When                                                                                                                       | Color     | Icon          | Label              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | --------- | ------------- | ------------------ |
| Run here       | a command and a host                                                                                                       | green     | Play          | Run on <host>      |
| Lead's step    | the agent does it                                                                                                          | cool blue | Bot           | <agent>'s step     |
| Outside Termix | a command and where to run it                                                                                              | amber     | External link | Run outside Termix |
| In an app      | no command: you click through a page or check something by eye                                                             | violet    | Mouse pointer | Do it yourself     |
| Finish         | the last step, with no command, whose title starts with "Finish"; the Finish card that ends a runbook without one (1.4.17) | neutral   | Flag          | Finish             |

Two chips can go on any kind: **Secret** (a lock: the step captures a secret or reads one on its standard input) and **Wait** (a clock: the step has a wait timer).

The next pending step, marked **Next**, has a 2 px border and a soft glow in its kind's color. The pending steps after it have a thin stripe in their kind's color on the left; done steps have the stripe dimmed. A failed step has a red stripe and the red **Failed** badge, whatever its kind. Replaced and skipped steps are grey. Color is never the only sign: every kind has its icon and its label too.

### Step colors

An admin can change the color of each kind in the plugin's settings (**Settings**, **Runbooks**, **Step colors**), and each person can set their own under **Your step colors**, which win over the admin's. A color is `#rgb` or `#rrggbb`; anything else is refused when you save. Leave a color empty for the built-in one, which suits light and dark themes. One color drives the kind's border, glow, stripe and dot. Failed stays red.

Each step shows:

- what to do and why, written by the agent
- the host and the exact command, with every `{{value}}` already filled in, and a Copy button
- where its standard input comes from, if it has one, and the secrets it captures, if any
- what you should see when it works, and the checks Runbooks tests on the output, if the agent set any
- its latest run (who, when, exit code, output) and any earlier runs
- a notes box, saved when you leave it; the agent can read it

### Run

**Run** shows the host and the exact command and asks you to confirm. The command then runs over SSH with the host's stored login. The step becomes Done on exit code 0 and Failed otherwise.

You do not wait for it. While the command runs, the step shows:

- its output as it arrives, standard output and standard error apart. The box follows the newest line; scroll up to read and it stays where you put it.
- **Running for m:ss**, the time since it started.
- **No output for Ns**, the time since it last printed anything. It turns to a warning after 30 seconds: the command may be stuck, or just quiet. See [FAQ](faq.md#how-do-i-see-if-a-command-stalled).
- **Stop**, which asks first, then ends the command. Runbooks sends it a TERM signal where the server accepts one and closes its session. The run is kept as Failed, "stopped by" you, with the output so far.

The page reads the output every second while a command of the runbook runs, and every 5 seconds otherwise. A step cannot be run again while it runs. When it ends, a message says how, and the step's status and captured values update.

If Termix restarts while a command runs, the run is kept as Failed with "interrupted: Termix restarted while it ran" and the output that had arrived (Runbooks saves it every 2 seconds). The command may still have finished on the host: check before you run it again.

### Checks

An agent can add checks to a step: rules such as "exit code is 0", "the output contains `active (running)`" or "the captured version matches `^1.2`". They are listed under **You should see**, and in the Run confirm, with an empty circle until the step runs. When the run ends, each gets a tick or a cross and a short reason, such as "expected stdout to contain 'active (running)'".

If any check fails, the step is Failed even when the command exited 0, and a red box under it lists the checks that failed. Read the output, then **Run** again or **Reopen** the step. Values captured by a run whose checks failed are not kept. For a step sent to a terminal, the checks are tested on the output you paste when you press **Mark done**; enter the exit code in the box next to it if a check needs one. **Mark failed** tests nothing.

### Wait timers

A step can ask you to wait after the step before it ended, for example two minutes after a restart. Until the step before it has ended, the step says "Waits 2 min after step 3". Once it has ended, the step counts down, "Wait 1:42 before you start", with the agent's reason, and **Run** and **Send to terminal** look greyed out. They still work: before the end they ask one question, "The wait is not over: 1:42 left (reason)", with the command. **Cancel** has the focus, so Enter or Esc cancels; **Start anyway** starts the step. A start before the end is recorded in the audit log, and the run shows "started 36 s early" in the step's history. At zero the step says "You can start now".

The timer starts when the step before it last ended: its run finished, or you marked it done or skipped it. Reopening that step stops the timer until it ends again.

### Send to terminal

**Send to terminal** types the command into a terminal to that host in one click, without pressing Enter, and brings that terminal to the front. Press Enter yourself, then paste the output into the box under the step and press **Mark done** or **Mark failed**.

**Mark done** needs at least one line of pasted output: it stays greyed out until you paste. **Mark failed** works with an empty box.

It uses a connected terminal to the host when one is open, the one on screen first. With none open, it opens one, waits for it to connect (up to 30 seconds), and then types the command. If the terminal does not connect in time, nothing is recorded: copy the command instead. The only questions it asks are the repeat and order questions below.

### Steps with no command

A step with no command (text to read, or something to do by hand) has **Done** and **Failed** buttons instead of Run. Either one records a run with who, when, the outcome and your note from the step's **Notes** box, and the step becomes Done or Failed. Agents read it like any other run.

### Steps outside Termix

A step that says **Run outside Termix: <where>** is for a command that does not run on a Termix host, such as PowerShell on a Windows PC. Press **Copy**, run the command there, paste the output into the box, and press **Done** or **Failed**. The step's checks test the pasted output. Copy is off while a value in the command has no value yet. Code blocks in a step's text also have a Copy button.

### Copy a value from the text

Click or tap a value in `code` in a step's text, the runbook's summary or a decision's options to copy it. It shows **Copied** beside it for a moment; if the browser does not allow the copy, a message says so and you can select the text by hand. With the keyboard, move to the value with Tab and press Enter or Space. Code blocks have a **Copy** button instead, and code inside a link opens the link (1.4.22).

### Settings steps

A step that shows **Settings of <plugin>** asks you to change a few of a plugin's settings. The card reads the settings now with your session and shows each key with its value now and the value asked, or **same**. Press **Apply**, check the list in the confirm, and your browser writes exactly those values with your own Termix role; the step is done when Termix takes them, or failed with Termix's words. Apply is off, with the reason, when the plugin is not installed, your role cannot change its settings, a key is not one of its settings, or a field may hold a secret: skip the step or mark it failed. When the page cannot reach Termix's settings, the card says **Set these by hand**: open Plugins, set the values there, and press **I set them**.

Runbooks' screens run in a frame (Termix 26.12.0 and later), which may read and write only Runbooks' own settings. For another plugin's settings on Termix 26.12.2 and later, the card shows the values asked, and **Apply** opens Termix's own prompt: it names the plugin, the scope and the step, and shows each value now and the new value, secrets only as set or not set. Press **Apply** there and Termix saves them with your own role; the step is done, or failed with Termix's words for each key. **Cancel** there changes nothing, and the step stays open. When Termix asks for a new click (it opens its prompt only within seconds of a click on the page, and a question such as "apply again?" can take longer), the card says so: press **Apply** again, and it does not ask the same questions twice. On Termix 26.12.0 and 26.12.1 the card says **Set these by hand**, as above (1.4.23).

A step can add or remove single items in a list setting, such as one path in an allow list, and leave the other items as they are (1.4.29). For a list, the card shows only what changes: a line **+ item** for each item added, a line **- item** for each item removed, and then "N other items do not change". **Show all** shows the whole list now and the whole list after. A step that gives the whole list shows its change the same way. Apply reads the list again at the click and adds or removes only those items, so an item someone added since the step was written stays. Through Termix's prompt, Termix itself adds and removes the items; a Termix whose prompt cannot do that makes the card say that list edits need a newer Termix, with Apply off.

### Agent steps

A step the agent does itself (read a dashboard, change a file, wait for a pipeline) is marked **Agent step** and says **Waiting for the agent** with the agent's name. It has no Run, Send to terminal or Done: Termix never runs it, and a command on it only says what the agent will run. When every step before it has ended, the agent ends it, done or failed, with a note and its output, which show in the step's history. You can **Skip** it (with a reason) or **Reopen** it.

The line under the runbook's title says which agent it belongs to and its task, such as "Agent: Lead agent · task T-42".

### Send to agent

When an admin has turned on [agent notifications](notifications.md) and the runbook says which agent it belongs to, every step has **Send to agent**. It asks "Send step N to <agent>?" with an optional note of up to 500 characters, and tells the agent to look at that step. The step's history shows "Sent to the agent by <you>", with the note. Use it to point the agent at an output, or to ask for the next steps.

### Standard input

A step can get its command's standard input from:

- the output of an earlier step (its standard output or standard error, from its latest finished run; for a step sent to a terminal, the output you pasted)
- a value, with one newline after it
- a secret: one an earlier step of this runbook captured, or one of yours or a shared one from the OpenBao Secrets library

The step says where it comes from: "Standard input: output of step 3 (stdout, 1.2 KB)", "value build_id" or "secret api_token (hidden)". The Run confirm shows the same, and the first 200 characters of a step's output or a value; never a secret. **Run** writes it to the command and then ends the input, so a command such as `docker login --password-stdin` or `jq .` reads it.

**Send to terminal** is off for such a step ("This step gets input from …: use Run"): Runbooks cannot type into a command's standard input there. Run is refused while the input is not there yet: the earlier step has not run, its last run failed (unless the agent allowed that), or the secret was never captured, expired or was deleted.

### Secrets

A step can capture a secret from its output, for example a token that a command creates. When its run ends done, Runbooks stores the secret in OpenBao, through the OpenBao Secrets plugin, for 7 days. A later step reads it as standard input, so you never copy it from one command to the next. If the step's pattern finds nothing, the step fails with "secret api_token: no match".

- The secret is never shown. Wherever its value would show in output (the step that made it, and every step that reads it), you see `[secret:api_token]`. The output of a step that captures a secret shows when its run ends, not while it runs.
- The step lists each secret it captures: "stored in OpenBao until <time>" or "not stored".
- When you mark the runbook **Done** or **Abandon** it, its secrets are deleted. When an agent closes it, they are deleted the next time someone with **Use secrets** opens the Runbooks tab. Anything left expires after 7 days.
- Running such a step needs the OpenBao Secrets plugin, connected, and its **Use secrets** permission. Without them the step says "Install and connect the OpenBao Secrets plugin to use secrets" and does not run.

### Make a secret and Ask for a secret

Two kinds of step put a secret in place without anyone seeing it (1.4.2):

- **Make a secret** says what it makes, such as "Make secret db_password: 32 letters and digits", and where it goes. Click **Make it**: Termix makes a new random value on the server and stores it. Nobody sees it, you included.
- **Ask for a secret** is for a value another site shows you once, such as an API token. Type or paste it into the field: it shows while you type, and **Hide** draws it as dots. Click **Save**. If the step gives a pattern, a value that does not match is refused. The value is sent once and never shown again.

The value goes to the runbook's own secrets (7 days, deleted when the runbook ends, like a captured secret), to your secrets or the shared ones in OpenBao Secrets, or to an app path that other programs read (with OpenBao Secrets 1.0.5 or later, where an admin allows that path). Later steps get it on their standard input, and every later output shows `[secret:<name>]` instead of it. The step's run says "Made secret db_password" or "Saved secret api_token", never the value. Only a person can make or save one: agents never can.

Without the OpenBao Secrets plugin, or while it is not connected, the step says **Do it by hand**: for Make a secret, what to make in a password manager (such as 32 letters and digits), then where to save it in OpenBao or Vault (the KV engine, the path and the field, each with Copy). Mark the step **Done** when you have. A later step that reads the secret says where to get it.

### Recovery steps

A recovery step is a way back: it undoes a change when something went wrong. It has a box with a black and red striped outline and a **Recovery** heading, and it is never the next step: Next, the bar and the progress pass over it. While it waits on an earlier step, it is one line that says when it can be used ("only if step 6 failed"); when it is not needed, it says why (also "step 6 failed, but step 6a fixed it"). When it can be used, the box shows the step, and **Arm** is right under the reason. Arm asks first, with the reason, and its confirm does the step: **Arm and run…** runs its command, **Arm and mark done…** marks a step with no command done. A step that needs more from you (pasted output, a VM, a choice, settings, a secret, a terminal) shows its controls after **Arm…**, and **Disarm** hides them again. Runbooks refuses a start of a recovery step that was not armed.

### Amended steps

An agent can fix a step, or add a step after it, in place. A fixed version of step 3 is **3a**, right after it, and step 3 folds to **Replaced by 3a**: open it to see its runs. A replaced step counts as ended and does not run again. An extra step after step 3 is also 3a (then 3b). Later steps keep their numbers. Each amended step says **Amended by <agent>: <reason>**, and a fixed version shows the old command struck through above the new one. Run it as any step: the same confirm, repeat guard and host check apply. The runbook list says **amended** while an amendment has not run.

To go back to a replaced step, skip its fixed version first, then **Reopen** the replaced step. That works only while the fixed version never ran.

### Skip, reopen and hide

- **Skip** records an optional reason. Every pending step has it.
- **Reopen** puts a step back to pending. Its runs stay in the history.
- **Hide output from agents** replaces the step's output, and values captured from it, with `[hidden by owner]` wherever an agent reads them. Use it for steps that print secrets.
- **Mark done** or **Abandon** at the top closes the runbook. Closed runbooks cannot run steps until reopened.

### Finish a runbook

Every runbook ends with a **Finish** card after its last step (1.4.17), old runbooks too. It is not a step: it has no number, and the step counts and the progress line do not count it. Its button says **Done · closes the runbook**: one press marks the runbook done, as **Mark done** at the top does, and deletes the secrets the runbook captured. When every step has ended, the bar names the Finish card, **Go to step** (N) goes to it, and the rail shows it as the last dot. A done runbook's card shows who marked the runbook done, and when. An abandoned runbook's card is not done, as its open steps are not.

An agent can end a runbook with a Finish step of its own instead, to put its own words there: the last step, with no command, whose title starts with "Finish". The runbook then has no Finish card. Done on that step ticks the step and marks the runbook done (1.4.16).

While other steps are still open (pending, and needed), Runbooks asks first, with the number of steps not done:

- **Finish and close the runbook** (the default: Enter) closes the runbook, and on a Finish step ticks the step too. The open steps stay as they are.
- **Only tick this step**, on a Finish step only, ticks it and keeps the runbook open, so you can come back to the open steps. The Finish card has no step to tick.

Done, failed, skipped and replaced steps, and steps that are not needed, are not open. **Failed** on a Finish step does not close the runbook. **Reopen** at the top, or on the Finish step, changes nothing else; the Finish card is then not done again.

### When Termix asks again

- **Repeats.** A step that already ran, or a command that ran on the same host in the last 24 hours on any runbook, needs an explicit **Run again**. The question shows who ran it last, when, and the exit code.
- **Order.** A step that comes after a pending step needs **Run out of order**.
- **Wait.** A step whose wait timer has not ended needs **Start anyway**, in one question with **Cancel** first.
- **Standard input.** A step whose input is not there yet (an earlier step that has not run or failed, a value with no value, a secret that is gone) cannot run, and says why. A change of where the input comes from counts as a change of the step.
- **Secrets.** A step that uses a secret needs the OpenBao Secrets plugin and its Use secrets permission.
- **Changes.** If the agent changed the step or a value since you loaded the page, the run is refused and the page reloads, so you never run a command you did not see.
- **Missing values.** A step whose `{{value}}` has no value yet cannot run. It names the missing values.
- **Host keys.** **Run** refuses a host whose key Termix has not stored yet. Open a terminal to that host once, accept its key, and run the step again.
- **SSH only.** Run and Send to terminal refuse a host that does not take SSH, such as a remote desktop host.

## Values

A command can use `{{name}}`. The value comes from the runbook's values: the ones the agent set, then values captured from earlier steps' output (a later capture wins). The values table at the top shows each value and where it came from. Values are pasted in as plain text, with no shell quoting.

A step's text, its expected result and its `where` can use `{{name}}` too (1.4.3), with the same values: a click step can say "find `{{ts_ip}}` in the admin console" and show the address. In the text a value always shows as text, never as a link, a heading or other formatting, and inside code it shows as it is; a Copy button copies it filled in. A value that is not set yet shows as "(value ts_ip: not set yet)" and the step names it, but you can still mark the step done or failed.

## More

- [Agent API and MCP](agent-api.md): the endpoints, the MCP tools, and how to have an agent write runbooks
- [Agent notifications](notifications.md): the webhook, its payload and how to check its signature
- [Security](security.md): what an agent can and cannot do, the checks on every run, and where secrets live
- [FAQ and limits](faq.md)
