**English** | [简体中文](zh-CN/usage.md)

# Using Desktop and Web

This guide covers the parts of the interface that need more than a sentence in
the [README](../README.md): hosts, search, the files panel, Codex sessions,
Settings and keyboard shortcuts. Desktop and Web share the same interface;
differences are noted where they exist.

## Hosts

A host is a `zotigod` the client talks to. Every client has a built-in **Local**
host (the daemon on the same machine as Desktop, or on the Web server) and can
save remote hosts.

### Add a remote host

1. Open the host menu at the top left and choose **Settings** (or press
   ⌘, / Ctrl+,).
2. Under **General → Connections**, click **Manage**.
3. Add a name, the daemon origin (for example `http://dev:8766`) and its daemon
   token, then click **Test**.
4. Pick the saved host from the host menu.

Use **Add HTTP header** for each gateway credential. For a daemon behind Cloudflare Access, enter `CF-Access-Client-Id` and `CF-Access-Client-Secret` from a service token allowed by the application's Service Auth policy. Keep the daemon token in its own field. Mobile has the same controls under **Devices**. Header values are stored alongside the daemon token and are masked when editing. To change the daemon origin, re-enter the values or remove those headers.

The address must be the daemon's reachable address, not `0.0.0.0` and not the
Web UI URL. A remote daemon must be recent enough to offer directory browsing
and `/files/capabilities`; an older one shows an upgrade message. Use
**Settings → Versions and updates** to update it.

### What switching does

Projects, source inspection, Workspace creation, sessions, events, images and
file editing all use the selected daemon, and file paths refer to that daemon's
machine. Switching hosts checks the connection, asks before discarding drafts or
unsaved edits, and clears the previous host's view. It does not stop work
already running on either daemon.

Desktop remembers its host per device; Web remembers it per browser tab.
Conversation selection and ordering are kept separately for each host.

### Where profiles and tokens are stored

Saved hosts and their daemon tokens are stored in an owner-only `hosts.json`
next to the backend preferences: `ZOTIGO_WEB_DATA_DIR` (default `~/.zotigo/web`)
for Web, Electron's user-data directory for Desktop. Profile lists never return
the token. On a Web server, saved hosts are shared by every signed-in user of
that server, but switching in one tab does not switch another.

Renaming a host keeps its identity. Changing the address, token or HTTP headers replaces it,
so other Web tabs must reload and reselect it. If you change the address or
token of the active connection, the client first switches to Local. The Local
host itself is configured by the startup environment and cannot be edited here.

The browser talks to its Web backend, and the backend talks to the selected
daemon. Desktop connects through its main process. Both use HTTP(S) with bearer
authentication; there is no SSH tunnelling. Use HTTPS outside a trusted network,
because plain HTTP does not encrypt the daemon token. Web login and daemon
authentication are separate.

Older clients ignore the saved-host fields and leave `hosts.json` in place; they
cannot use remote profiles.

## Main Agent preview

Open **Settings → Main Agent** on a compatible host. Main Agent, automatic summaries and automatic review all default to off. Before opening the first conversation, use the regular model picker to choose a favorite, a global Zotigo profile, or a Codex model and reasoning effort. **Global default** follows the host’s default profile until first use. The first launch creates a dedicated project, workspace and
conversation. Change models within the same runtime beside the message box.

To move between Zotigo and Codex, choose **Switch runtime** in Main Agent
settings. For an ordinary workspace conversation, open the model picker
beside the message box and choose a model from the other runtime. On desktop
or Web, find **Switch runtime** under **Custom**. This works with Main Agent
off. Finish active turns, approvals, queued inputs and terminal jobs first.
Channel sessions and ordinary sessions with pending callbacks, watches or
schedules cannot switch.

On mobile, compare the current and new models before tapping **Switch**.
Use the back arrow to revise your choice or close the picker to leave without switching.
In the two-pane iPad layout, the picker and confirmation align with the
settings list or conversation composer in the right pane.

Confirm to start the handoff. Progress appears at the end of the conversation.
You can keep drafting or send messages in other conversations. Return to the
same conversation to see the result. Sending resumes after the handoff, and
drafts are never sent automatically.

Up to eight visible messages (1,200 UTF-8 bytes each and 4,096 total)
transfer directly. For longer conversations, check both models and choose
how to transfer context. Opening the preview makes no model call.

For Main Agent, check which background features follow the switch and
where they send excerpts from other conversations. A global profile can
point to a different service from the workspace profile of the same name.
If those settings change before the switch finishes, review a fresh preview.

* **Current model** (default) generates a summary before the switch.
* **Target model** receives the existing summary, if available, and a larger
  selection of visible dialogue before the switch. Choose this only if you
  agree to send that history to the destination service even if the switch fails.
* **No new summary** carries only the available summary and limited excerpts.
  Details may be missing. Looking up the original text later uses context.

Either new summary uses extra tokens. A failed summary leaves the runtime
and history intact. Choose a different method or retry and confirm again.
There is no automatic fallback. You can request cancellation before the
switch is saved. A request already sent may still be billed, and a retry
may cost extra. If the connection drops, check the active model first.

The session ID, history, tasks and usage remain. The new runtime starts
with a fresh model context. Its next local input includes dialogue and any
summary as reference material. It can retrieve earlier text with
`read_session`. Earlier fork points and provider caches do not transfer.
Main Agent summaries and reviews can follow the main conversation or use
a separate model.

By default, tracked results appear on the board without a model call.
Automatic review applies to newly registered tasks. It does not evaluate
ordinary conversations without a tracked task. Turning off Main Agent
also disables summaries and reviews. Changes persist on this host without
a restart. History and previously dispatched work remain.

On compatible hosts, first enable asks you to confirm **Full access** or
choose **Auto**. Full access lets the assistant and sessions it creates run
tools without asking. Existing conversations keep their own access. Main
Agent can send to sessions with matching prompt settings and equal or
stricter approval requirements.

On compatible hosts with automatic review enabled, new delegations report
back by default. Ask for silence or say “only tell me if the checks fail”.
Silent tasks still receive a review. Conditional reports require an explicit
match from the reviewer. The update appears in the original conversation after review,
even if you leave it. Copy and fork actions stay with the original answer.
With review off, only the board updates. Enabling review applies to new
registrations. Changing access during a task can also prevent its report.

On hosts that support follow-up reviews, continue in the delegated session
if a review found missing information or a blocker. After the assistant
replies and the session is quiet for 30 seconds, automatic review can send
the latest task criteria and excerpts of your later messages and the
assistant’s replies to the selected review model. Those excerpts may
include unrelated topics. This uses additional tokens even if session
summaries and chat reminders are off. The reviewer checks whether the reply
contains evidence for the current assignment. Your message alone cannot
verify the work. The review does not dispatch work or run tools.
Silent and conditional reporting preferences still apply.

Expand the task to see the latest assessment, time and quoted evidence.
Partial progress stays under **Needs attention**. A manual close is
separate from a verified result. Daily usage includes the additional
review calls. The original review retains its own usage.

When you send a new local message, Main Agent can see recent excerpts from
other active workspaces on this daemon, including sessions you started
yourself. The daemon uses the latest completed, failed or interrupted turn.
Channel sessions, archived sessions and internal reviews are excluded.
This lookup starts no new turn and creates no task. Excerpts can contain
private text and count toward the main model's input.

**Update session summaries automatically** is optional. After 30 seconds of
inactivity, the summary model receives the previous summary and a bounded
selection of new dialogue. It defaults to the main model. No historical
batch is started on opt-in. Stopping summaries preserves existing summaries.
Daily usage shows summary calls separately and estimates injected context
at four bytes per token once per turn. Repeated requests can include it again.
After a crash, unfinished summaries appear on their start day as interrupted
with unknown charges. The daemon does not retry them automatically.

On supported hosts, enable **Track tasks from conversations** after turning on
automatic summaries. It starts off. The same summary call can use recent task
titles from that session to add or update unfinished commitments from new
direct requests. The board links back to the source session. A reported
resolution is a result, without independent verification. Close or reopen
tasks on the board, or ask Main Agent to correct the goal. Tracking
does not dispatch work, schedule reminders or make another model call.
Disabling summaries stops tracking. Existing tasks remain.

**Highlight important updates in chat** is off by default. To use it, enable
Main Agent, open the main conversation once, then enable automatic summaries
and turn on this switch. The summary model
can flag new turns you start directly in other eligible sessions. The host groups
flagged updates and may send summaries and recent excerpts to the current main
model. Each batch uses one extra model call without tools. The result can be a
reminder in the main conversation or no message. Reminder decisions follow the
main model even if summaries and reviews use fixed profiles. Daily usage lists **Reminder
decisions** separately, even if the model stayed quiet.

Disabling Main Agent or automatic summaries turns reminders off. Turning them
back on requires a fresh opt-in. Earlier activity is not replayed. Task reviews,
silent delegations and conditional reports keep their own settings.

The dedicated project and workspace are protected from deletion, even while
Main Agent is off. Already queued or admitted delegations continue after
permission checks. Unreadable tasks fail individually. If a source session
is archived or deleted, the shared review is excluded from automatic context.
When generation details are available, managed subagent tokens appear
separately. Otherwise the parent turn total already includes them.

On startup, a client that restores a host with Main Agent enabled opens the
main conversation. The first open can create it without sending a prompt.
Turn off **Settings → Main Agent → Open Main Agent on launch** to restore
the previous Desktop or Web view, or to start on Home on iOS. The preference
applies to this client and host. Switching hosts, reconnecting or returning
from another screen does not trigger automatic navigation.

On iPhone and compact iPad windows, tap Back from the main conversation to
reach the project list. The checklist in the conversation header opens tasks.
On Home or in the wide iPad sidebar, tap **Main Agent** above search to
return to chat. The checklist and chart alongside it open tasks and daily
usage. Choose a single day, the seven days ending on that day, or tasks
needing attention across all dates. Expand a task to see its result and open
its session. Expand a usage stage to see token details.

On Desktop and Web, select the first icon in the left toolbar to open
**Main Agent**. Select **Tasks** at the top right to open the task list alongside chat.
Its toolbar opens the full **Task board** or **Usage**. Select **Main Agent** to return. Select a session directly in the project tree to continue
working there. On narrow Web screens, open the sidebar from the title bar.
The following report controls apply to Desktop and Web.

Switching between conversation, board and usage preserves the selected dates, board filters and expanded details while the host stays open.

The board opens on the last seven days of registrations, revisions and follow-up reviews.
Use the period menu for 30 days or **Single day**. Single day reveals the
calendar, previous and next day buttons, and **Today**. Switch between
**By status** and **By day** without changing the date or status filter.
Each card shows current status. Its date follows the last registration,
revision or follow-up review within the selected period, even if the task changed later.
Expand a task to see its full goal, criteria and individual session results.
**All alerts** temporarily ignores both filters. Select it again to restore them. A reviewed task still needs verification. Select a linked
task to inspect its session or handle approvals. Queue-mode results appear here without taking
over the conversation. A review can draw on the handoff, callback and recent
dialogue sent to the selected review model. Verify outcomes in the
original session before accepting the work.

A card groups deliveries for one goal. Ask the assistant to review related
work together and specify the evidence you need. Correct a goal in chat to
start a new version. Earlier results stay in **History and usage** along
with instruction excerpts, callbacks, execution IDs and linked token counts.
While expanded, history refreshes with the board, including work that finishes
after a revision. A ≥ sign marks partial token counts.
A revision alone sends no new work. Cancelling tracking leaves accepted work
running. The task host stores instruction excerpts. Reviews can send goals
and acceptance criteria to the selected profile.

The badge counts tasks needing attention, including reports awaiting
delivery. **All alerts** looks across dates. A session can be waiting for
approval or a reply on another input. Open it to check. Ask the assistant
to close the task after verification. A shared turn can appear on more than
one card. Use daily totals to avoid counting it twice.

Open **Usage** in Main Agent or **Settings → Main Agent**. Select a date
or step between days in the displayed client time zone. Each foreground turn,
delegated turn and review is attributed to its own completion day. Older
execution receipts fall back to the time their watch fired.
Compare foreground inference, delegation, review, approval classification
and compaction. Expand a turn to see model, first-text latency (including
approval waits), queue delay and batch references. Execution turns and
review batches count once. Reasoning tokens are included in output when
reported. A dash means unknown or unavailable. ≥ indicates a partial value.
These counts overlap host usage. External runtimes and transport retries
can limit coverage. The page does not estimate currency amounts.

### Following a delegation

On Desktop and Web, click a report heading with a chevron to expand or collapse its text. Reports with question marks, tables and session reminders stay visible in full. Use the conversation icon to preview the original message or nearby conversation. If there are several sources, choose one first. The checklist opens the task. After submission, the receipt shows only the available session and task links. Queued and unconfirmed submissions retain their text labels.

On Desktop and Web, task previews and **Related tasks** show the status, version and progress together. Choose **Expand** for a longer update or open the requirements to check the full goal, instructions and acceptance criteria. When you open an earlier assignment, its progress and sources belong to that version.

Previews render Markdown tables, code and web links. Expand the previous or next message for context, or choose **Open session** for images and local files. Previewing saved text leaves the conversation’s unread status unchanged.

Each mobile report keeps its title, update and actions together. If an older heading ends mid-sentence, tap the checklist to read the full goal in the task details.

Tap **View original** to preview a report’s source, **Open session** to continue working or the checklist to see progress and expand requirements. The task board lets you expand several rows at once. The second line shows the execution workspace and session when available. Filter by task, workspace or session name. In **Needs attention**, search covers the alert sources. Expanding a row loads the full assignment. On supported hosts, use **…** to mark a task complete, close it or reopen it. These actions only change tracking.

In an ordinary chat, Main Agent or a new draft, tap **+ → Add to chat** and select sessions. Tap **Done** to return to the draft. On iPad you can also tap **+** beside a sidebar session or long-press its row. Remove individual references above the message field. Adding references keeps the chat open and does not send anything.

A dispatch row records the submission status at that time. Select **View task** for the assignment, acceptance criteria and result. Open **Session details → Related tasks** in the execution session (**… → Related tasks** on mobile). The list opens on unfinished assignments, including blocked and partial results. Choose **Ended** or **All** to inspect earlier work. Each page shows up to five tasks, one per task ID. Older hosts show at most 20 assignments and may include completed work under Open. One conversation can cover several tasks. An assignment can be older than the current version. Previewing it never reruns it. Links in assistant replies navigate only within the selected host.

### Tasks beside the conversation

In Desktop and Web, open **Tasks** from the conversation toolbar or the right panel. Select **+** to open a new tab and choose **Tasks**. The host has one task tab. While selected, it follows you between conversations. Closing the tab leaves the tasks themselves unchanged. It includes alerts across dates and the last seven days of work. The Results and Ended groups start collapsed. The task panel and board show the execution workspace and session below the title. Duplicate names and unavailable labels are omitted. A count such as **+2** indicates two more sessions. Combine keywords from the task title, goal, workspace and session name to find tasks. The panel opens matching groups. Select a task row or board card to expand or collapse it in place. You can keep several open to compare results. The source and session links stay together. For multiple results, each starts with its session link. Expand the rows beneath them to inspect follow-up evidence, task instructions and acceptance criteria. **History and usage** includes available instruction excerpts. Tasks, Background notifications and file previews share the same right panel width. Drag the divider in any tab to adjust the split for this window. Select **↗** to open the execution session. When there are several, choose one from the menu. Use the board button for other dates.

**Session details → Related tasks** opens the task tab filtered to that conversation, including older assignments. Expand a row to read that assignment’s version in place. This list is read-only. Select the × on the conversation filter to return to the previous list. Switching conversations clears the filter.

Hover over a row, focus it with the keyboard or expand it to see the controls. On touch screens they stay visible. Select **+** to add the task to the Main Agent draft. From another session this takes you to the main conversation. Add several tasks or select the checkmark in the side panel to remove a reference. Right-click a sidebar session and choose **Add to chat** to append a reference to the current draft, including a regular or new chat. This keeps the current chat open and works even when Main Agent is off. Nothing sends automatically.

On supported hosts, select **…** on a task row or card to mark work complete, close it without accepting it, or reopen a closed task. Ending tracking does not stop a running session. Reopening starts a fresh revision and does not revive watches or rerun work. Human completion preserves earlier review results. Tasks requiring personal acceptance stay in Needs attention after successful review.

## Workspace session order

Drag a session onto another row to reorder it, or onto its workspace title to move it to the top. The sidebar shows the new order as soon as you drop it.

## Activity view

On Desktop and Web, following a session link or returning to the previous conversation keeps your current sidebar view and Activity filter. Use the locate button to find the current session in the project tree.

The project tree and pinned items omit the dedicated Main Agent workspace and its project when it has no other workspaces. Existing ordinary sessions in that workspace appear under Ungrouped. The main conversation stays out of Activity, even when unread. Use the **Main Agent** shortcut to open it.

Select the bell to see unread sessions and the last seven calendar days of activity across projects on the current host. On iPhone the bell is beside the device name on Home. On iPad it is in the sidebar. Tap it again to return to projects, or use **Search all sessions** to find an older conversation.

The Channel filter defaults to pinned sessions, including those in a pinned workspace or project. Choose all or none to change which Channel sessions appear. Each client remembers the filter separately for each host.

When you resume an older conversation, the activity view groups it under the local date of its latest activity. Sending a follow-up during a running turn also counts. Unread conversations appear in the Unread group until read.

## Archive management

Open **Settings → Archive management** or follow **View archives** after archiving. Desktop and Web start on the workbench host and let you choose another host for this page. On iPhone and iPad, open the row under Device for the connected host. Search by name or location, or filter by type. The list covers the last 30 days by archive time, regardless of when a session was last active. Older archives are not deleted.

- Restore a session to its original workspace or Ungrouped sessions. Removed pins and Channel bindings stay removed.
- If a session disappeared with its workspace, find it under Sessions or by searching. Confirm the workspace and any required project before restoring. Other sessions archived separately stay archived.
- When restoring a project, choose which archived workspaces to restore with it. None are selected by default. If only some steps succeed, review the message and retry the unfinished steps.
- For retained sessions marked as coming from a deleted workspace, **View history** shows read-only text messages. It cannot recover deleted files.

## Search

Press ⌘K / Ctrl+K or click the sidebar search icon. The palette opens on
**All** with recent sessions and quick actions. On hosts with unified search,
switch tabs without retyping your query.

| Tab | Results |
| --- | --- |
| All | Projects, workspaces and one result per session, with an excerpt when available |
| Sessions | Session titles only |
| Messages | Individual messages, newest first, with author and time when available |
| Projects and workspaces | Matching locations, without pagination |

Scroll down or use the arrow keys to load more sessions or messages. Click
anywhere on the result or press Enter to open the session at the match.
Press Esc to close the palette. Separate words with spaces to match them in
any order within one title or one message. For message search include at
least one word of two or more characters. Otherwise the phrase is literal.

Message text search uses 2–64 characters. Archived sessions and workspaces
are excluded. There is no date cutoff. New messages can take a little time
to be indexed. Older hosts retain the original search without tabs.

Inside a conversation, ⌘F / Ctrl+F searches its messages, including ones not yet
loaded.

## Adding project folders

Folders are chosen with a directory browser that reads the selected daemon's
file system, including for Local and Desktop; no native folder dialog is used.
You can enter a directory, go to its parent, select several folders, or use the
current folder. Directory listings are capped at 1,000 entries with a visible
notice.

## Files panel

Open the side panel at the top right. Choose **Browse files** on a new tab (**+**), or press ⌘P / Ctrl+P.
File tabs, text reading positions, subagents and background notifications follow the conversation. An empty conversation shows the open task tab if available. Returning to a file restores its position. Use the folder button to reveal the tree in a narrow panel.
Closing the last tab collapses the panel. Hiding the panel keeps the tabs and applies across conversations in this window.
⌘⌥B / Ctrl+Alt+B shows or hides the side panel. Project paths, a Workspace's
**Browse files**, Artifacts, Notes and Markdown directory links open the same
panel.

- The Workspace tree sits beside file tabs. The panel can be resized, expanded
  or hidden without closing files.
- Markdown opens as a preview with a source-editing toggle and autosave. Other
  text files open in the editor; ⌘S / Ctrl+S saves.
- Images and videos open in viewer tabs. Other binary files are not supported.
- Text files can be previewed up to 5 MiB and edited up to 1 MiB. A save is
  rejected if the file changed on disk since it was opened.
- The filename filter applies to loaded entries. Expand folders or refresh to
  update listings.
- Open files and drafts survive switching conversations on the same host, but
  tabs are not restored after reloading the app.

Session details are available from the details button at the top right.

### Files on iPhone and iPad

Open **Settings → Files** or browse files from a workspace or conversation.
Tap the path, enter a file or folder path, then tap **Go** on the keyboard.
Clear the field and tap **Go** to list registered sources and workspaces.

Text opens for reading. Long-press to select and copy. Markdown shows formatted
content, and code (including HTML) shows source. Large files use plain text.

For writable files up to 256 KiB, tap **Edit** at the top right to change the
source. **Save** returns to the updated preview. **Cancel** asks before discarding
changes. A failed save keeps the draft. If the remote version changed, copy your
edits before tapping the reload icon beside the path. For files you cannot edit,
the preview shows up to 131,072 characters.

## Conversations

- Type `/` in Desktop, Web or Mobile to refresh the list of skills on the
  connected daemon. Reopen the menu after moving a skill. Existing sessions
  include skills from their workspace.
- The composer sends in one of two modes: **steering** adds the message to the
  running turn, **queue** sends it after the turn finishes. ⌘Enter / Ctrl+Enter
  uses the other mode; the default is set in **Settings → General**.
- While a turn is stopping, the Stop button is disabled to prevent duplicate
  requests. You can stop the next turn once it starts.
- Tool calls, approvals, subagents, Markdown, Mermaid diagrams and images are
  rendered inline. Approval requests can be approved, or denied with an optional
  reason. Each session has its own approval mode (Manual, Auto or Full access).
  On iPhone and iPad, tap **Deny** to enter a reason, then **Confirm deny**.
  **Cancel** clears the reason and leaves the request pending.
- Select a Codex activity to see its target, status and duration when available.
  The copy button copies the displayed activity data as JSON. Consecutive calls
  share a group. New activity types show their Codex name and available details.
  Activities synced later appear when you scroll back to their original turn.
  They do not count toward the current group or trigger a full history download.
  If the conversation is too short to scroll, select **Load earlier messages** at the top.
- Open **Subagents** or select a delegation in the timeline to read a reviewer’s
  tasks, tool activity and reports in order. Each follow-up adds a round to the
  same reviewer. Two reviewers with the same name stay separate. Older daemon
  events without a subagent ID keep their original presentation.
  On mobile, tap a delegation tool call to jump directly to its round. To
  see the full list, tap **… → Subagents** in the conversation header.
  This menu item shows the count and appears only when there are subagents.
  The back arrow returns from a transcript to your place in the list, then
  from the list to conversation actions. Turn on Reduce Motion to skip the slide animation.
  The close button takes you back to the conversation.
  On Desktop and Web, the list and transcript header show the runtime, model
  and reasoning effort when available. The full working directory wraps at
  the top of the transcript so you can select and copy it.
- Selected conversation text can be translated into the language chosen in
  **Settings → General → Translation language**.
- Tap **+ → Photo library** on iOS to select photos and videos together, **Camera** to take a photo or record a video, or **Choose file** to browse Files. Allow microphone access to record sound. Tap a clip to preview it before sending.
- Each message accepts five attachments. Images and ordinary files share a 20 MiB budget, including up to 5 MiB per model image. With an updated daemon, MP4, MOV, M4V and WebM videos on iOS have a separate 512 MiB total budget. Keep the app open during a long upload. A proxy may impose a lower limit.
- Earlier daemons accept up to 20 MiB per video and return video previews up to 32 MiB. Desktop and Web retain a combined 20 MiB upload budget and 32 MiB video preview limit. On iOS, if the system has removed a cached video from an unsent draft, remove the attachment and select it again.
- Videos upload to the selected daemon. The message includes a file link for tools to access. Open the link to preview the uploaded video. Playback depends on device codec support.

## Codex sessions

On Desktop, Web and mobile, Codex async questions let you select an option or write your own answer. Submit before the turn ends to send your answer to the same conversation. At turn end, unanswered cards close and answered questions remain in history. Conversation search can still take you to the original question text and options.

When the daemon can find a `codex` executable, new sessions can use Codex instead
of the Zotigo agent. Codex uses its own login and model catalog; the API profiles
in **Settings → Models** do not affect it. **Settings → General → Sync sessions**
imports recent Codex sessions from the host, and the Models page can reload the
Codex model list.

Imported Codex messages that contained screenshots show the image thumbnails
above the original request. The generated attachment text is hidden only when
its file paths match the recorded images. Images are fetched through the selected
daemon's authenticated image API, not read from the client machine. If the
original temporary file was deleted, the thumbnail shows an unavailable state
with a retry option.

The daemon's Codex discovery rules are described in the
[daemon installation guide](https://github.com/jayyao97/zotigo/blob/master/docs/installation.md#codex-discovery-in-background-services).

## Scheduled tasks

On Desktop and Web, open **Scheduled** in the sidebar. **Current** groups recurring
and one-time schedules separately, with the next runs first and paused tasks
last in each group. Each card shows its project and workspace. **Completed**
lists finished schedules by latest run, newest first, 20 per page.
Select a task in a conversation’s notifications to open it directly.
Changing the timing of a completed schedule offers **Save and enable**.
Editing only its title or prompt leaves it completed. If the task finished
while you were saving a new time, you can also choose **Enable** in **Completed**.

Each schedule runs a prompt either in a new session
each run or by delivering it into an existing session. Create one with **New
schedule** and pick a preset (once at a time, hourly, daily, weekdays, weekly)
or a custom five-field cron expression; times use the browser time zone unless
you change it. A new-session schedule may set its own runtime; otherwise it
uses the workspace's default profile. Editing a new-session schedule can change
its runtime and model for later runs; a schedule that delivers into a session
uses that session's model. Each schedule can be paused, resumed, run
now, edited, or deleted, and its run history links to the sessions it started.
You can also ask the agent in a session to create a schedule. The session's
**Background notifications** panel lists schedules that deliver into or were
created by that session, and messages a schedule delivers are labelled
**Scheduled task**.

On mobile, **Settings → Scheduled** uses the same **Current** and **Completed**
views. Use the controls at the bottom to page through completed schedules.
Tap a schedule to see
its details and run history, pause or resume it, run it now, edit it, or
delete it. A one-time schedule takes `YYYY-MM-DD HH:MM` in the phone's local
time. Daily, weekday and weekly schedules take `HH:MM`, hourly ones a minute,
and custom ones a cron expression, all in the time zone shown on the form,
which starts as the phone's. A conversation's **… → Notifications** sheet lists the
schedules that deliver into or were created by that conversation.

## Channels

The **Channels** page in the sidebar connects a Feishu/Lark bot to the daemon,
lists the groups it belongs to, and binds a group or topic to a Workspace or
session. The daemon owns the connection, so it keeps working when the client is
closed. Field-level behavior (sender policies, `/bind`, progress detail) is in
the [zotigod API reference](https://github.com/jayyao97/zotigo/blob/master/docs/zotigod-api.md#channels).

Connection settings can supply a default runtime for new sessions. Set a Zotigo profile or a Codex model and reasoning effort. A workspace alias may override that default, and a group may override the alias. Without an override at any level, new sessions use the workspace's default Zotigo profile. Binding an existing session uses its own runtime.

A bot owner can mention the bot with these commands in a group:

| Command | Effect |
| --- | --- |
| `/bind oncall shared` | Bind the workspace named by the alias and share a session for top-level mentions in an ordinary group. |
| `/bind oncall topic` | Create a session per topic. This is the initial workspace binding default and the only mode allowed in a Feishu topic group. |
| `/mode`, `/mode shared`, `/mode topic` | Show or change how new conversations start. Replies to previously bound topics in the same workspace continue their own session. Switching back to shared resumes the group's shared session. |
| `/new` | In the main chat of a shared group, release the idle shared session. The next accepted mention creates its replacement. Session history and existing topics remain available. |
| `/model` | Show the current runtime's choices. Use a Zotigo profile, or a Codex model and optional reasoning effort, within that runtime. |

## Settings

Open with ⌘, / Ctrl+, from the host menu, or from the account menu at the bottom of the sidebar, which also has a **Usage** shortcut. Esc returns to the conversation.

Models, Usage and Versions and updates each have a host picker. It starts on the host the workbench is showing; changing it does not switch the workbench. Host-related General settings follow the workbench host; client preferences such as interface language and thinking display are shared across hosts.

| Page | Contains |
| --- | --- |
| General | Interface language (English or 简体中文), default send mode, translation language, thinking display, channel activity in the sidebar, session sync, connections (hosts), performance diagnostics |
| Models | Model profiles on a chosen host, connection test, favourite models, Codex model refresh |
| Usage | Token activity on a chosen host over time, filterable by model and source (Channels or not), with per-session rankings. Period details default to **By profile** on supported hosts. Each row calculates its own cache hit rate and shows a dash if no cache reads were recorded. Switch to **By model** for the original breakdown. Zotigo groups by profile key and shows the current label, adding the key to distinguish duplicate labels. Codex groups by recorded model with a Codex badge, including a separate unknown-model row when needed. Unassigned usage lacks reliable attribution. Sessions open from the ranking only when it shows the workbench host |
| Versions and updates | Installed client and daemon versions, stable, development or Git branch channel, check, prepare and apply updates |

In **Settings → Models**, choose **Edit**, enter a **Display name** and save. Leave it blank to use the profile name. For example, you can label `claude-opus-5-5` as “Work” while existing sessions, defaults and favorites still reference `claude-opus-5-5`. This leaves the actual model unchanged.

In **Settings → Models** on Desktop and Web, choose **Delete** next to a profile and check its name in the dialog. **Cancel** has focus by default. Press Esc to return to the list or choose **Delete** to confirm. Sessions using that profile may need to switch to another one.

**Settings → Models → Favorite models** saves favorites on the selected daemon. Desktop, Web and Mobile share the same list. New lists start empty. Add favorites manually. Clients ignore old local favorites. Changes appear on other devices when they return to the foreground or refresh within 30 seconds while active.

Under **Settings → Models → Web search**, choose Tavily or DeepSeek for the selected host and save its search API key. Leaving a key blank keeps its stored value. To remove the old provider’s key when switching, select its **Clear saved API key** option before saving. New native workers use the saved settings. When an agent registers a session completion watch, **Background notifications** shows the watched session and lets you cancel a pending watch.

Updates are described in the daemon's
[Application updates](https://github.com/jayyao97/zotigo/blob/master/docs/application-updates.md)
guide. Desktop quits and relaunches itself when an update is applied. On iOS,
**Settings → Versions and updates** updates the connected daemon the same way;
the app itself updates through its own distribution channel.

## Keyboard shortcuts

| macOS | Windows / Linux | Action |
| --- | --- | --- |
| ⌘K | Ctrl+K | Search sessions, Workspaces and messages |
| ⌘P | Ctrl+P | Open the files panel |
| ⌘⌥B | Ctrl+Alt+B | Show or hide the side panel |
| ⌘F | Ctrl+F | Find in conversation |
| ⌘, | Ctrl+, | Settings |
| ⌘S | Ctrl+S | Save the file in the editor |
| ⌘Enter | Ctrl+Enter | Send in the other mode (steering or queue) |
| Esc | Esc | Close the palette or Settings |

On an iPad with a hardware keyboard, the mobile composer follows the same rules: Return sends, Shift-Return adds a line, and ⌘Return or Ctrl-Return sends in the other mode.

The Feishu Channel connection settings on Desktop, Web and mobile accept a trusted COT hostname. Clear the field to use the default, `fsopen.bytedance.net`.

## Saved messages and activity

* The bookmark beside a message lets you **Save for later** or **In one hour**. In one hour saves directly to Later and moves the message back to To do on this device when due, without sending a notification.
* Activity has Recent, Unread, To do and Later. To do includes live approvals, blocking questions, explicitly saved messages and delivered task decisions. Approvals and questions must be answered in their original session. Handling a saved message or decision leaves its task and read state unchanged. The clock moves an item to Later for one hour. Bring it back at any time. These marks are local to this client and host.
* Type @ at the start of a word in an existing conversation. Pick a session or task. Filter by type to see more matches. Type keywords to include closed tasks. Type @ again to add another reference. On Desktop and Web use the arrow keys and press Enter or Tab to insert the selected reference. Press Escape to dismiss the menu. Desktop and Web show a compact label. Hover for the full draft label or delete the reference as one unit. On the Main Agent board, choose **+** on multiple task cards to append them to the draft without leaving the board or sending a message. The label and identifier become part of the prompt when sent.
* Describe several assignments together or use **Multiple assignments** to start a list. Find it in the **+** menu beside the Main Agent message field. Give each item its own destination, constraints and desired report. The model decides how to split them and can ask for clarification. Use **Open session** on a receipt to visit its destination and **View task** to check its details. An uncertain submission requires verification before retrying. The retry control prepares an editable request for just that failed call. It never resubmits the batch.
* While reading earlier messages or drafting a reply, tap the new updates count to return to the latest reports. Open **Activity → Unread** for unread conversations.
