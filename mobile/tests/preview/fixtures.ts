import { favoriteKey, type ModelFavorite, type FavoritesChange } from "@zotigo/shared/modelFavorites";
import type { ModelSettings, SettingsUpdate } from "@zotigo/shared/modelSettings";
import { pickedImageInput } from "../../src/core/imageInput";
import { attachmentPng } from "./attachment";
import type {
  DisplayItem,
  CatalogProjectDetail,
  CatalogWorkspace,
  ZotigoSession,
  CatalogSessionProjection,
  SessionDisplayEvent,
  QueuedInput,
} from "@zotigo/shared/zotigod";
import type { MainRuntime } from "@zotigo/shared/mainAgent";
import type { Fetch } from "../../src/core/client";

const now = "2026-10-11T09:30:00Z";
const png = attachmentPng;
type Fault =
  | "none"
  | "offline"
  | "unreachable"
  | "unauthorized"
  | "catalog"
  | "save-conflict"
  | "source-unavailable"
  | "runtime-rejected"
  | "runtime-long"
  | "runtime-preview-failed"
  | "send-rejected"
  // A daemon with no channel rows encodes its Go nil slices as null.
  | "channels-empty";
type HostState = {
  taskClosed?: boolean;
  main: import("@zotigo/shared/mainAgent").MainSettings;
  archives?: import("@zotigo/shared/archives").ArchiveItem[];
  favorites?: ModelFavorite[];
  runtimeSwitch?: Promise<void>;
  lastHandoff?: MainRuntime["handoff"];
  cancelledSwitch?: string;
  previewCount?: number;
  favoriteRead?: Promise<void>;
  forkHold?: Promise<void>;
  /** The daemon's update job; each status read advances an applying job one step. */
  update?: import("@zotigo/shared/updates").UpdateStatus;
  /** Held update actions answer only once released (see holdUpdate). */
  updateHolds?: Map<string, Promise<void>>;
  /** The next request for an action fails with this HTTP status. */
  updateFailures?: Map<string, number>;
  updateCalls?: string[];
  /** Keeps an applied update waiting for running work until cancelled. */
  updateWaits?: boolean;
  /** A cancel was accepted; the daemon's worker returns to "ready" before the next request, unseen by the client. */
  updateCancelled?: boolean;
  schedules?: import("@zotigo/shared/schedules").Schedule[];
  repositories?: import("@zotigo/shared/clientTypes").ManagedRepository[];
  cancelledNotifications?: Set<string>;
  cotDomain?: string;
  channelRuntime?: { agent?: string; profile_name?: string; model?: string; reasoning_effort?: string };
  channelAliases?: { name: string; target: string; runtime?: HostState["channelRuntime"] }[];
  groupRuntime?: HostState["channelRuntime"];
  channelPolicies?: Record<string, string>;
  fault: Fault;
  pins: { kind: string; id: string }[];
  projects: CatalogProjectDetail[];
  workspaces: CatalogWorkspace[];
  sessions: Map<
    string,
    {
      runtime: ZotigoSession;
      title: string;
      workspaceId?: string;
      /** Last activity; relative to the real clock so Home shows a spread of ages. */
      activityAt: string;
      items: DisplayItem[];
      pinned: boolean;
      archived: boolean;
      queue?: QueuedInput[];
    }
  >;
  files: Map<string, { content: string; revision: number }>;
  streams: Map<string, Set<ReadableStreamDefaultController<Uint8Array>>>;
  bindings: Map<string, string[]>;
  sends: Set<string>;
  historyRequests: number;
  translationRequests: number;
  lastTranslationText?: string;
  videoUpload?: { path: string; dataBase64: string; sizeBytes: number };
  lastSubmission?: {
    sessionId: string;
    body: Record<string, unknown>;
    accepted: boolean;
  };
};
function display(
  sequence: number,
  type: DisplayItem["type"],
  extra: Partial<DisplayItem> = {},
): DisplayItem {
  return {
    id: `display-${sequence}`,
    sequence,
    type,
    created_at: now,
    ...extra,
  };
}
function history(work: boolean): DisplayItem[] {
  const prefix = work ? "Work" : "Home";
  const old = Array.from({ length: 30 }, (_, i) =>
    display(i + 1, i % 2 ? "assistant_message" : "user_message", {
      content: [
        {
          type: "text",
          text:
            i % 2
              ? `Verified step ${Math.ceil(i / 2)}. The workspace tests pass and the daemon connection stays scoped to this device.`
              : `Check the ${prefix.toLowerCase()} workspace, step ${Math.ceil((i + 1) / 2)}.`,
        },
      ],
    }),
  );
  return [
    ...old,
    display(31, "turn_completed", {
      turn: { id: "old-turn", duration_ms: 42300 },
    }),
    display(32, "turn_started", { turn: { id: "active-turn" } }),
    display(33, "user_message", {
      turn: { id: "active-turn" },
      content: [
        {
          type: "text",
          text: `${prefix}: review the **multi-host mobile architecture** and improve reconnect reliability. Show the relevant changes before applying them.

### Workspace checks

| Workspace | Before | After |
| --- | --- | --- |
| Global | 44 | 7 |
| Mobile | 41 | 7 |
| CLI | 44 | 62 |

### Refresh behavior

| Action | Expected result |
| --- | --- |
| Open the skills menu | Read the current workspace from disk |
| Switch devices | Refresh the available skills |
| Open a new session | Use the selected workspace |

- Check [client.ts](src/client.ts).
- Verify the refresh behavior.`,
        },
        {
          type: "image",
          image: { url: "/tmp/codex-input.png", mime_type: "image/png" },
        },
      ],
    }),
    display(34, "assistant_message", {
      content: [
        {
          type: "text",
          text: "I’ll check the host boundary, then review stream recovery and draft persistence.\n\n### Implementation plan\n\n- Keep credentials scoped to an immutable connection.\n- Resume event streams from the last durable sequence.\n- Preserve unsent drafts when switching devices.\n\nThe relevant code is [client.ts](src/client.ts).\n\n![Architecture preview](/sessions/session-shared/images/preview)\n\n```ts\nconst client = new DaemonClient(connection, fetch);\nawait client.health();\n```\n\n```mermaid\nflowchart LR\n Phone[Mobile app] --> VPN[Tailscale / VPN]\n VPN --> Home[Home daemon]\n VPN --> Work[Work daemon]\n```\n\n| Area | Result |\n| --- | --- |\n| Host isolation | Passed |\n| Stream reconnect | Needs one fix |",
        },
        {
          type: "reasoning",
          text: "The native screen should own its connection lifetime. Volatile deltas cannot be used as a durable replay cursor; requests and credentials must remain tied to the chosen daemon.",
        },
        { type: "tool_call", tool_call: { id: "web", codex_activity: true, name: "codex.webSearch", arguments: "{}" } },
        { type: "tool_result", tool_result: { tool_call_id: "web", tool_name: "codex.webSearch",
          json: { action: "openPage", url: "https://example.org/docs/reconnect", duration_ms: 2755, status: "completed" } } },
      ],
    }),
    display(35, "assistant_message", {
      content: [
        {
          type: "tool_call",
          tool_call: {
            id: "tool-read",
            name: "exec_command",
            arguments: JSON.stringify(
              {
                cmd: "pnpm test && git diff --stat",
                workdir: "/workspace/zotigo-mobile",
              },
              null,
              2,
            ),
          },
        },
      ],
    }),
    display(36, "assistant_message", {
      content: [
        {
          type: "tool_result",
          tool_result: {
            tool_call_id: "tool-read",
            tool_name: "exec_command",
            text: "Tests: 28 passed, 28 total\nTime: 1.92 s\n\n mobile/src/core/client.ts   | 14 +++++++++-----\n mobile/src/core/timeline.ts | 22 +++++++++++++++++-----\n\nAll host isolation and reconnect regression checks passed.",
            exit_code: 0,
          },
        },
        {
          type: "image",
          image: {
            url: "/sessions/session-shared/images/preview",
            mime_type: "image/png",
          },
        },
      ],
    }),
    display(37, "assistant_message", {
      subagent: {
        subagent_id: "subagent_preview", round: 1, tool_call_id: "review-1",
        name: "Architecture review",
        status: "completed",
        description: "Inspect daemon boundaries",
      },
      content: [
        { type: "tool_call", tool_call: { id: "reader-test", name: "exec_command",
          arguments: JSON.stringify({ cmd: "pnpm test reader" }) } },
        { type: "tool_result", tool_result: { tool_call_id: "reader-test", tool_name: "exec_command",
          text: "Reader tests passed", exit_code: 0 } },
        {
          type: "text",
          text: Array.from({ length: 12 }, (_, i) =>
            `Check ${i + 1}: the connection retains its own session cursor and pending reader after a device switch.`
          ).join("\n\n") + "\n\nReview complete: no cross-host state sharing was found.",
        },
      ],
    }),
    display(38, "assistant_message", {
      content: [
        { type: "tool_call", tool_call: { id: "review-2", name: "send_subagent_message",
          arguments: JSON.stringify({ subagent_id: "subagent_preview", message: "Check the reader cleanup again." }) } },
        { type: "tool_call", tool_call: { id: "denied", name: "spawn_subagent", arguments: "{}" } },
      ],
    }),
    display(39, "assistant_message", {
      subagent: { subagent_id: "subagent_preview", round: 2, tool_call_id: "review-2",
        name: "Architecture review", status: "running", description: "Check the reader cleanup again." },
      content: [
        { type: "text", text: "The pending reader is released on disconnect. No remaining findings." },
        { type: "tool_call", tool_call: { id: "child-web", codex_activity: true, name: "codex.webSearch", arguments: "{}" } },
      ],
    }),
    display(40, "assistant_message", {
      content: [
        { type: "tool_result", tool_result: { tool_call_id: "review-2", tool_name: "send_subagent_message", text: "Accepted" } },
        { type: "tool_result", tool_result: { tool_call_id: "denied", tool_name: "spawn_subagent",
          result_type: "execution-denied", reason: "Extra reviewer denied" } },
      ],
    }),
    display(41, "approval_request", {
      turn: { id: "active-turn" },
      approval: {
        id: "approval-preview",
        turn_id: "active-turn",
        pending: [
          {
            tool_call_id: "write-1",
            source: "subagent:Architecture review",
            tool_name: "apply_patch",
            description: "Update event-stream cancellation",
            arguments:
              '{"path":"src/client.ts","change":"Cancel the reader when leaving the conversation"}',
            reason: "Apply the reviewed change to your workspace.",
            risk_level: "low",
          },
        ],
      },
    }),
    display(42, "interaction_request", {
      turn: { id: "active-turn" },
      interaction: {
        id: "question-preview",
        kind: "user_input",
        turn_id: "active-turn",
        status: "pending",
        questions: [
          {
            id: "scope",
            header: "Scope",
            question: "Which change should be reviewed?",
            is_other: true,
            options: [
              {
                label: "Reconnect",
                description: "Review the stream cancellation change.",
              },
              { label: "Drafts", description: "Review draft persistence." },
            ],
          },
          {
            id: "checks",
            header: "Validation",
            question: "Which check should run?",
            is_other: false,
            options: [{ label: "Unit tests" }, { label: "Typecheck" }],
          },
        ],
      },
    }),
    display(43, "request_retry", { retry: { request_id: "preview-retry", status: "waiting", attempt: 1, delay_ms: 3000 } }),
    display(44, "request_retry", { retry: { request_id: "preview-retry", status: "recovered", attempt: 1, delay_ms: 0 } }),
    display(45, "model_usage_updated", { context_usage: { tokens: 12000, window: 100000 } }),
    // A linked child must not turn an execution-denied receipt into a navigation link.
    display(46, "assistant_message", {
      subagent: { subagent_id: "subagent_denied", round: 1, tool_call_id: "denied",
        name: "Extra reviewer", status: "failed" },
    }),
  ];
}
function makeHost(work: boolean): HostState {
  const label = work ? "Work" : "Home";
  const root = work ? "/work/zotigo-mobile" : "/workspace/zotigo-mobile";
  const projects: CatalogProjectDetail[] = [
    {
      id: "project-mobile",
      name: "Zotigo Mobile",
      created_at: now,
      updated_at: now,
      sources: [
        {
          id: "source-ui",
          project_id: "project-mobile",
          kind: "git",
          canonical_path: root,
          source_key: "ui",
          created_at: now,
          updated_at: now,
        },
        // Enough sources that the source lists offer search.
        ...["daemon", "docs", "design", "website", "scripts", "notes"].map((name) => ({
          id: `source-${name}`,
          project_id: "project-mobile",
          kind: name === "notes" ? ("folder" as const) : ("git" as const),
          canonical_path: `${work ? "/work" : "/workspace"}/${name}`,
          ...(name === "notes" ? {} : { remote_url: `git@github.com:zotigo/${name}.git` }),
          source_key: name,
          created_at: now,
          updated_at: now,
        })),
      ],
    },
    {
      id: "project-daemon",
      name: work ? "Company tools" : "Personal automation",
      created_at: now,
      updated_at: now,
      sources: [],
    },
  ];
  const workspaces: CatalogWorkspace[] = [
    {
      id: "workspace-main",
      project_id: "project-mobile",
      title: "iOS client · feature/mobile",
      root_path: root,
      status: "ready",
      created_at: now,
      updated_at: now,
    },
    {
      id: "workspace-review",
      project_id: "project-mobile",
      title: "Stream recovery review",
      root_path: root + "-review",
      status: "ready",
      created_at: now,
      updated_at: now,
    },
    {
      id: "workspace-error",
      project_id: "project-mobile",
      title: "Experimental checkout",
      root_path: root + "-experiment",
      status: "error",
      error: "Source branch is unavailable. Choose a valid base ref and retry.",
      created_at: now,
      updated_at: now,
    },
  ];
  const sessions: HostState["sessions"] = new Map();
  // Minutes since last activity: one running, one unread, then read conversations
  // from minutes to weeks old, spread over two workspaces and no project.
  const ages = [0, 5, 25, 3 * 60, 26 * 60, 3 * 24 * 60];
  const homes = ["workspace-main", "workspace-main", "workspace-review", "workspace-main", undefined, "workspace-review"];
  for (let i = 0; i < 14; i++) {
    const id = !work && i === 13 ? "sess_main_agent" : !work && i === 12 ? "sess_release" : i === 1 ? "sess_api" : i ? `session-${i}` : "session-shared";
    const activityAt = new Date(Date.now() - (ages[i] ?? (i + 3) * 24 * 60) * 60_000).toISOString();
    sessions.set(id, {
      runtime: {
        read_state: {
          version: 1,
          read_version: i < 2 ? 0 : 1,
          completed_sequence: 1,
          unread: i < 2,
        },
        id,
        state: i ? "paused" : "running",
        live: true,
        session_tools_version: homes[i] ? 1 : undefined,
        working: !i,
        working_directory: root,
        agent: "codex",
        model: "gpt-5.3-codex",
        reasoning_effort: "high",
        approval_policy: "auto",
        created_at: activityAt,
        context_usage: { tokens: 18340, window: 200000 },
      },
      workspaceId: i < homes.length ? homes[i] : "workspace-main",
      activityAt,
      title: i
        ? [
            `${label}: Fix keyboard safe-area handling`,
            "Review daemon API contracts",
            "Implement persistent drafts",
            "Optimize long conversation scrolling",
          ][i % 4] + (i > 3 ? ` · ${i}` : "")
        : `${label}: Multi-host mobile architecture`,
      items: i === 2 ? [
        display(1, "turn_started", { turn: { id: "old" } }),
        display(2, "assistant_message", { content: [{ type: "text", text: "Earlier draft history" }] }),
        display(3, "turn_completed", { turn: { id: "old" } }),
        display(4, "turn_started", { turn: { id: "new" } }),
        display(5, "assistant_message", { content: [{ type: "text", text: "Latest draft saved" }] }),
        display(6, "turn_failed", { turn: { id: "new", reason: "Model provider refused this request: example explanation." } }),
        ...Array.from({ length: 17 }, (_, n) => display(n + 7, "assistant_message", {
          turn: { id: "old" }, content: [{ type: "text", text: "Synced draft " + n }],
        })),
      ] : i
        ? [
            display(0, "turn_started", { turn: { id: "complete" } }),
            display(1, "user_message", {
              turn: { id: "complete" },
              content: [
                {
                  type: "text",
                  text: "Please investigate the issue and propose a small, tested change.",
                },
              ],
            }),
            display(2, "assistant_message", {
              content: [
                {
                  type: "tool_call",
                  tool_call: {
                    id: "read-source",
                    name: "read_file",
                    arguments: '{"path":"src/client.ts"}',
                  },
                },
              ],
            }),
            display(3, "assistant_message", {
              content: [
                {
                  type: "tool_result",
                  tool_result: {
                    tool_call_id: "read-source",
                    tool_name: "read_file",
                    text: "Connection lifetime is scoped to the selected device.",
                  },
                },
              ],
            }),
            display(4, "assistant_message", {
              content: [
                {
                  type: "tool_call",
                  tool_call: {
                    id: "check-tests",
                    name: "exec_command",
                    arguments: '{"cmd":"pnpm test"}',
                  },
                },
              ],
            }),
            display(5, "assistant_message", {
              content: [
                {
                  type: "tool_result",
                  tool_result: {
                    tool_call_id: "check-tests",
                    tool_name: "exec_command",
                    text: "52 tests passed.",
                  },
                },
              ],
            }),
            display(6, "assistant_message", {
              content: [
                {
                  type: "text",
                  text: "The investigation is complete. The next step is to validate the behavior on a real iPhone.",
                },
              ],
            }),
            ...(i === 1 ? [display(7, "interaction_request", {
              interaction: {
                id: "codex-question-trip",
                kind: "user_input",
                turn_id: "complete",
                status: "pending",
                reply_as_message: true,
                questions: [{
                  id: "q1",
                  question: "如果现在能瞬间到一个地方待半天，你想去哪儿？",
                  is_other: true,
                  options: [{ label: "海边听浪" }, { label: "山里散步" }, { label: "老街吃小吃" }],
                }],
              },
            })] : []),
            ...(i === 1 ? [] : [display(8, "turn_completed", { turn: { id: "complete" } })]),
          ]
        : history(work),
      pinned: i === 0,
      archived: false,
    });
  }
  if (!work) {
    const release = sessions.get("sess_release")!;
    release.title = "Check iPad navigation";
    release.items = [
      display(1,"user_message",{content:[{type:"text",text:"Check that split view keeps the selected conversation."}]}),
      display(2, "assistant_message", { content: [{ type: "text", text: [
        "The selected conversation and draft survived both rotations.",
        "### Rotation results\n\n| Device | Result |\n| --- | --- |\n| iPad | **Passed** |\n\n[Release notes](https://example.org/notes)",
        "Portrait kept the conversation list and the draft in place. Opening the keyboard left enough room to read the last reply.",
        "After rotating to landscape, the selected workspace stayed visible in the sidebar. The conversation kept its reading position.",
        "I switched between the project list and the conversation twice. The draft was still there when I returned.",
        "With larger text enabled, the conversation title wrapped without hiding the Back button or the task actions.",
        "The narrow split view moved the project list behind Back. Expanding the window restored the same selection.",
        "I also tested a long report. Its preview scrolls independently of the button that opens the full session.",
        "No messages were sent during these navigation checks.",
      ].join("\n\n") }] }),
      display(3,"turn_completed",{turn:{id:"rotate"}}),
    ];
    const assistant = sessions.get("sess_main_agent")!;
    projects.push({ id: "main-project", name: "Main Agent", created_at: now, updated_at: now, sources: [] });
    workspaces.push({ id: "main-workspace", project_id: "main-project", title: "Main Agent",
      root_path: "/workspace/main", status: "ready", created_at: now, updated_at: now });
    assistant.workspaceId = "main-workspace";
    assistant.title = "Main Agent";
    assistant.runtime = { ...assistant.runtime, updated_at: new Date().toISOString(), agent: "zotigo", state: "running", model: "preview" };
    assistant.items = [
      display(1, "user_message", { content: [{ type: "text", text: "What is left for this release?" }] }),
      display(2, "turn_started", { turn: { id: "release" } }),
      display(3, "assistant_message", { content: [
        { type: "tool_result", tool_result: { tool_name: "send_session_message", json: {
          session_id: "sess_release", command_id: "dispatch-1", status: "accepted",
          task_id: "task_release", task_version: 1, title: "Long assignment instruction ".repeat(10),
        } } },
        { type: "text", text: "The [iPad split view](#session-sess_release) needs one more check. I’ll track the test log and follow up when it arrives." }] }),
      display(4, "turn_completed", { turn: { id: "release" } }),
      display(5, "assistant_message", { id: "main_report_build", report:{kind:"task",title:"Verify release build",task_id:"task_build",version:1,sources:[{session:"sess_release",sequence:1}]}, content: [{ type: "text", text: "The release build is ready." }] }),
      display(6, "assistant_message", { id: "main_report_preview", report:{kind:"task",title:"Check iPad navigation",task_id:"task_release",version:1,sources:[{session:"sess_release",sequence:2}]}, content: [{ type: "text", text: "The iPad split view passed the navigation checks." }] }),
    ];
  }
  return {
    main: { enabled: !work, initial_profile: "", current_profile: "balanced", review_enabled: false, default_dispatch_notify: true, task_followup_review: true,
      runtime_selection: true, runtime_handoff_choice: true, current_runtime: { agent: "zotigo", profile: "balanced" },
      review_profile: "", context_enabled: false, tracking_enabled: false, context_profile: "", inbox_supported: true, inbox_enabled: false },
    fault: "none",
    pins: [],
    projects,
    workspaces,
    sessions,
    files: new Map([
      ["README.md", { content: [
        "# Zotigo mobile", "", "Read files on **your device**. See the [connection code](src/client.ts#connect).", "",
        "- Select and copy text", "- Edit the source when ready", "",
        "| Format | Display |", "| --- | --- |", "| Markdown | Preview |", "| HTML | Source |", "",
        "```ts", "const status = await connect(host);", "```", "", "![Example](preview.png?v=1)", "",
        "```mermaid", "graph LR", "  Phone --> Home", "```",
      ].join("\n"), revision: 1 }],
      ["client.ts", { content: '// Zotigo mobile connection\nexport function connect(host: string) {\n  return fetch(host + "/health");\n}\n', revision: 1 }],
      ["notes.txt", { content: "Release notes\n  Keep this indentation.\n\nEnd of notes.", revision: 1 }],
      ["large.txt", { content: "Long file, plain text.\n".repeat(12000), revision: 1 }],
    ]),
    streams: new Map(),
    bindings: new Map(workspaces.map((w) => [w.id, ["source-ui"]])),
    sends: new Set(),
    historyRequests: 0,
    translationRequests: 0,
  };
}
const hosts = { home: makeHost(false), work: makeHost(true) };

// Usage: about four months of tracked days ending today, deterministic per date.
const usageTracked = 120;
function usageDayTotal(date: string): number {
  let seed = 0;
  for (const char of date) seed = (seed * 31 + char.charCodeAt(0)) % 100003;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (seed % 7 === 0 || weekday === 0) return 0;
  return Math.round((seed % 97) * 41000 * (weekday === 6 ? 0.3 : 1));
}
function usageTotals(total: number) {
  const input = Math.round(total * 0.92);
  const cacheRead = Math.round(input * 0.86);
  return { total, input: input - cacheRead, cache_read: cacheRead, cache_write: 0, output: total - input, cache_input: input, turns: Math.max(total ? 1 : 0, Math.round(total / 60000)) };
}
function usageDays(from: string, to: string) {
  const first = new Date(Date.now() - usageTracked * 86400000).toISOString().slice(0, 10);
  const days = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86400000) {
    const date = new Date(at).toISOString().slice(0, 10);
    if (date < first) continue;
    const total = usageDayTotal(date);
    if (total) days.push({ date, ...usageTotals(total) });
  }
  return { days, first };
}
function usageSum(days: Array<{ total: number }>) {
  return usageTotals(days.reduce((sum, day) => sum + day.total, 0));
}
function usageActivity(query: URLSearchParams) {
  const scale = query.get("model") === "gpt-5.3-codex" ? 0.25 : query.get("channel") === "only" ? 0.1 : 1;
  const { days, first } = usageDays(query.get("from")!, query.get("to")!);
  const scaled = days.map((day) => ({ ...day, ...usageTotals(Math.round(day.total * scale)) }));
  const all = usageDays(first, new Date().toISOString().slice(0, 10)).days;
  const range = usageSum(scaled);
  const peak = all.reduce((best, day) => (day.total > (best?.total ?? 0) ? day : best), all[0]);
  return {
    usage_query_version: 1,
    tracking_since: `${first}T03:00:00Z`,
    range,
    all_time: usageSum(all),
    by_profile: range.total ? [
      { profile_name: "studio-primary", display_name: "Studio", runtime: "zotigo", ...usageTotals(Math.round(range.total * 0.4)) },
      { profile_name: "studio-backup", display_name: "Studio", runtime: "zotigo", ...usageTotals(Math.round(range.total * 0.3)) },
      { profile_name: "", runtime: "codex", model: "gpt-5.3-codex", ...usageTotals(Math.round(range.total * 0.25)) },
      { profile_name: "", runtime: "unknown", ...usageTotals(Math.round(range.total * 0.05)) },
    ] : [],
    by_model: range.total ? [
      { model: "claude-opus-4", runtime: "zotigo", ...usageTotals(Math.round(range.total * 0.7)) },
      { model: "gpt-5.3-codex", runtime: "codex", ...usageTotals(Math.round(range.total * 0.25)) },
      { model: "", runtime: "zotigo", ...usageTotals(Math.round(range.total * 0.05)) },
    ] : [],
    days: scaled,
    peak_day: peak ? { date: peak.date, total: peak.total } : null,
    current_streak_days: 4,
    longest_streak_days: 23,
  };
}
function usageSessions(host: HostState, query: URLSearchParams) {
  const { days } = usageDays(query.get("from")!, query.get("to")!);
  const total = usageSum(days).total;
  if (!total) return { usage_query_version: 1, sessions: [] };
  const ids = [...host.sessions.keys()].slice(0, 5);
  const shares = [0.34, 0.21, 0.12, 0.07, 0.04];
  const sessions = [...ids, "deleted-session"].map((id, index) => ({
    session_id: id,
    models: index === 1 ? ["gpt-5.3-codex"] : ["claude-opus-4"],
    channel_turns: index === 2 ? 30 : 0,
    last_completed_at: new Date().toISOString(),
    ...usageTotals(Math.round(total * (shares[index] ?? 0.02))),
  }));
  return { usage_query_version: 1, sessions: sessions.slice(0, Number(query.get("limit") ?? 50)) };
}

const envelope = (data: unknown) => Response.json({ code: "ok", data });
// A managed daemon one development release behind; applying walks through
// waiting, applying and verifying on successive status reads.
async function updateResponse(host: HostState, method: string, body: Record<string, unknown>) {
  const action = method === "GET" ? "status" : String(body.action);
  (host.updateCalls ??= []).push(action);
  const failing = host.updateFailures?.get(action);
  if (failing) {
    host.updateFailures!.delete(action);
    return failure("Service unavailable", failing, "http_error");
  }
  // The daemon answers at once; a held request only reaches the client late.
  const hold = host.updateHolds?.get(action);
  const reply = answerUpdate(host, method, body);
  if (hold) await hold;
  return reply;
}
function answerUpdate(host: HostState, method: string, body: Record<string, unknown>) {
  const status0 = host.update;
  if (host.updateCancelled && status0?.phase === "waiting") {
    host.updateCancelled = false;
    status0.phase = "ready";
  }
  const target = { version: "0.0.5-dev.8", commit: "8f3c2a1b9d0e4f5a" };
  const status = host.update ??= {
    component: "daemon", branch_updates: true, version: "0.0.5-dev.7", commit: "2b7d9e0c4a1f3e6d", custom: false,
    channel: "development", phase: "idle", checked_at: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(), target,
  };
  const steps = ["waiting", "applying", "verifying", "completed"] as const;
  if (method === "GET") {
    const at = steps.indexOf(status.phase as (typeof steps)[number]);
    if (at >= 0 && at < steps.length - 1 && !(status.phase === "waiting" && host.updateWaits)) status.phase = steps[at + 1];
    if (status.phase === "completed" && status.target) Object.assign(status, target, { target: undefined });
    return envelope({ ...status });
  }
  if (body.action === "branches") return envelope({ ...status, branches: ["feature/desktop", "master"] });
  if (body.action === "channel") {
    status.channel = body.channel as typeof status.channel;
    status.target = status.channel.startsWith("branch:") ? { ...target, commit: "a".repeat(40) } : target;
  }
  if (body.action === "check") status.checked_at = new Date().toISOString();
  if (body.action === "prepare") status.phase = "ready";
  if (body.action === "apply") status.phase = "waiting";
  if (body.action === "cancel") {
    // As the daemon: only a waiting update can be cancelled; an accepted
    // cancel is recorded and still answers "waiting".
    if (status.phase !== "waiting") return failure("no update is waiting", 409, "conflict");
    host.updateCancelled = true;
  }
  return envelope({ ...status });
}
const failure = (message: string, status = 400, code = "fixture_error") =>
  Response.json({ code, message }, { status });
function publish(host: HostState, id: string, event: SessionDisplayEvent) {
  if (event.type === "item") host.sessions.get(id)?.items.push(event.item);
  const bytes = new TextEncoder().encode(
    `event: ${event.type}\ndata: ${JSON.stringify(event.type === "item" ? event.item : event.type === "delta" ? event.delta : event)}\n\n`,
  );
  for (const controller of host.streams.get(id) ?? [])
    controller.enqueue(bytes);
}
function projection(host: HostState, id: string): CatalogSessionProjection {
  const session = host.sessions.get(id)!;
  const workspace = host.workspaces.find((w) => w.id === session.workspaceId);
  return {
    runtime: session.runtime,
    availability: "available",
    organization: {
      session_id: id,
      project_id: workspace?.project_id ?? null,
      workspace_id: workspace?.id ?? null,
      title: session.title,
      pinned_at: session.pinned ? now : null,
      pinned_position: session.pinned ? 0 : null,
      workspace_position: null,
      self_archived_at: session.archived ? now : null,
      workspace_archived_at: workspace?.status === "archived" ? now : null,
      revision: 1,
      created_at: session.activityAt,
      updated_at: session.activityAt,
    },
  };
}
const agents = {
  default_agent: "codex",
  agents: [
    {
      id: "codex",
      label: "Codex",
      availability: "available",
      version: "preview-fixture",
      capabilities: {
        profiles: false,
        models: true,
        steering: true,
        approvals: true,
      },
      models: [
        {
          id: "gpt-5.3-codex",
          display_name: "GPT-5.3 Codex",
          is_default: true,
          supported_reasoning_efforts: ["medium", "high", "xhigh"],
        },
      ],
    },
    {
      id: "zotigo",
      label: "Zotigo",
      availability: "available",
      capabilities: {
        profiles: true,
        models: false,
        steering: true,
        approvals: true,
      },
    },
  ],
};

const modelSettings: Record<string, ModelSettings> = Object.fromEntries(["home", "work"].map(host => [host, {
  supports_display_name: true, revision: "1", web_search: { provider: "tavily", has_tavily_key: true, has_deepseek_key: false }, default_profile: "balanced", defaults: { context_window: 200000, max_output_tokens: 32000 },
  profiles: ["balanced", "review"].map(name => ({ name, display_name: name === "review" ? "Release reviewer" : name, provider: "openai", model: "gpt-5.3-codex", base_url: "", thinking_level: name === "review" ? "high" : "", context_window: 0, max_output_tokens: null, mode: "", has_api_key: true })),
}]));

/** Paths requested so far, for smoke checks on how often a screen reloads. */
const requested: string[] = [];
export const fixtureFetch: Fetch = async (input, init = {}) => {
  if (init.signal?.aborted) throw new Error("Fixture request aborted.");
  const url = new URL(input);
  requested.push(url.pathname);
  const key =
    url.hostname === "home.fixture.test"
      ? "home"
      : url.hostname === "work.fixture.test"
        ? "work"
        : undefined;
  if (!key)
    throw new Error(
      "The preview only accepts fixture daemon origins; no real network request was made.",
    );
  const host = hosts[key],
    path = decodeURIComponent(url.pathname),
    method = init.method ?? "GET";
  const body =
    typeof init.body === "string" && init.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : {};
  if (host.fault === "offline")
    throw new Error(
      "Fixture: device is offline. Reconnect your VPN and try again.",
    );
  if (host.fault === "unreachable")
    // A sleeping machine or a dropped VPN neither answers nor refuses: the
    // request stays open until the caller gives up.
    return new Promise<Response>((_, reject) =>
      init.signal?.addEventListener(
        "abort",
        () => reject(new Error("Fixture request aborted.")),
        { once: true },
      ),
    );
  if (
    host.fault === "unauthorized" ||
    new Headers(init.headers).get("Authorization") !== "Bearer fixture-token"
  )
    return failure("Fixture: daemon token is invalid.", 401, "unauthorized");
  if (path === "/health")
    return envelope({ status: "ok", protocol_version: "1", features: key === "work" ? [] :
      ["attention","main_agent_settings", "session_runtime_switch", "runtime_handoff_choice", ...(host.main.enabled ? ["main_agent","main_agent_links"] : [])] });
  if(path==="/attention")return envelope({links:[{session:"sess_release",title:"Check iPad navigation",through:3,unread:true},{task:"task_release",title:"Check split view",related_status:"attention"}],pending:[{kind:"input",session:"sess_release",sequence:4,title:"Review release notes"}]});
  if (key === "home" && path === "/main-agent/settings") {
    if (method === "PATCH") {
      if (body.switch_runtime) {
        const { handoff, ...target } = body.switch_runtime as MainRuntime;
        host.lastHandoff = handoff;
        if (host.fault === "runtime-rejected") return failure("handoff_failed: provider", 409, "handoff_failed");
        await host.runtimeSwitch;
        if (handoff && host.cancelledSwitch === handoff.operation_id)
          return failure("handoff_cancelled: cancelled", 409, "handoff_cancelled");
        host.main.current_runtime = target;
        host.main.current_profile = target.agent === "zotigo" ? target.profile : "";
      } else {
        if ("initial_profile" in body) delete host.main.initial_codex;
        if ("initial_codex" in body) host.main.initial_profile = "";
        Object.assign(host.main, body);
        if (body.enabled) host.main.choose_initial_approval = false;
      }
      if (!host.main.enabled) host.main.review_enabled = host.main.context_enabled = false;
      if (!host.main.context_enabled) host.main.tracking_enabled = host.main.inbox_enabled = false;
    }
    return envelope(host.main);
  }
  if (key === "home" && path === "/main-agent/task" && method === "POST") {
    if (body.task_id !== "task_release" || body.task_version !== 1 || body.action !== "complete") return failure("Wrong revision",409);
    host.taskClosed = true;
    return envelope({});
  }
  if (key === "home" && path === "/main-agent" && host.main.enabled) {
    if (method === "POST") return envelope({ session_id: "sess_main_agent" });
    const view = url.searchParams.get("view");
    const stamp = new Date().toISOString();
    if (view === "related") {
      const linked = url.searchParams.get("session_id") === "sess_release";
      const matched = linked && url.searchParams.get("filter") !== "open";
      const page = matched && !Number(url.searchParams.get("offset"));
      const tasks = Object.fromEntries(["Review changes", "Install build", "Test rotation", "Check the draft", "Check iPad navigation"].map((goal, i) => {
        const id = i === 4 ? "task_release" : "task_related_" + i;
        return [id, [{ id, version: 1, goal, source_turn: "release", state: "active", created_at: stamp, related_status: "verified" }]];
      }));
      return envelope({view, turns: [], events: [], related_total: matched ? 5 : 0, tasks: page ? tasks : {}});
    }
    if (view === "task") {
      const matched = host.fault !== "source-unavailable" && url.searchParams.get("task_id") === "task_release";
      return envelope({view,turns:[],tasks:matched ? {task_release:[{id:"task_release",version:1,goal:"Check iPad navigation",source_turn:"release",state:"active",created_at:stamp,acceptance:"Keep the conversation and draft on rotation."}]} : {},
        events:matched ? [{id:"event",title:"Check iPad navigation",target:"sess_release",review:{task_id:"task_release",version:1,created_at:stamp,state:"reviewed",verdict:"verified",target_sequence:3,calls:1,retries:0}}] : []});
    }
    if ((url.searchParams.get("until") ?? stamp) < stamp) return envelope({ view, events: [], turns: [] });
    const usage = { input_tokens: 2100, output_tokens: 780, total_tokens: 2880, reasoning_tokens: 417 };
    if (view === "usage") return envelope({ view, events: [], context_runs: [
      { stage: "inbox", session_id: "sess_main_agent", sequence: 1, finished_at: stamp, model: "preview",
        calls: 1, duration_ms: 980, usage: { input_tokens: 205, output_tokens: 109, total_tokens: 314 } },
    ], turns: [{ id: "plan", status: "completed",
      finished_at: stamp, usage, generations: [{ model: "preview", stage: "main", duration_ms: 2400,
        calls: 2, missing: 0, failures: 0, usage }] }] });
    const events = ["Check release evidence", "Review mobile navigation", "Verify usage totals", "Export diagnostics"].map((title, i) => ({
      id: "event-" + i, title, target: "sess_api", review: { task_id: i === 0 ? "task_release" : "plan", version:i === 0 ? 1 : undefined, created_at: stamp, calls: 0, retries: 0,
        state: ["reviewed", "waiting", "recorded", "recorded"][i], outcome: i === 3 ? "turn_failed" : undefined, verdict: i === 0 ? "partial" : undefined,
        followup: i === 0 ? { turn_id: "continued", sequence: 12, through: 13, finished_at: stamp, session_id: "review-2",
          previous_verdict: "needs_user", evidence: "The phone log confirms all navigation tests passed." } : undefined,
        summary: i === 0 ? "The iPad test log is missing. Attach it before approving the release." : i === 3 ? "Collect the device log and retry the export." : undefined },
    }));
    return envelope({ view, events, task_actions: true, tasks: { task_release: [{
      id:"task_release",version:1,goal:"Check release evidence",source_turn:"release",state:host.taskClosed ? "closed" : "active",
      user_action: host.taskClosed ? "complete" : undefined,created_at:stamp,acceptance:"Keep the conversation and draft on rotation.",
    }] } });
  }
  if (path === "/catalog/archives") {
    if (key === "work") return failure("Not found", 404, "not_found");
    const at = Date.now(), yesterday = at - 86400000;
    host.archives ??= [
      { kind: "session", id: "demo-chat", name: "Video uploads and playback", project_name: "Zotigo Mobile", workspace_name: "Stream recovery review", workspace_id: "workspace-review", at },
      { kind: "project", id: "demo-project", name: "Picocli", at: yesterday },
      { kind: "workspace", id: "demo-cli", name: "Command line", project_name: "Picocli", project_id: "demo-project", project_at: yesterday, at: yesterday },
      { kind: "session", id: "demo-help", name: "Improve CLI help", inherited: true, project_id: "demo-project", project_name: "Picocli", project_at: yesterday, workspace_name: "Command line", workspace_id: "demo-cli", workspace_at: yesterday, at: yesterday },
      { kind: "session", id: "demo-older", name: "Investigate skill discovery", at: yesterday - 5 * 86400000 },
    ];
    const items = [...host.archives];
    for (const [id, s] of host.sessions) {
      if (s.archived) items.push({ kind: "session", id, name: s.title, at: Date.parse(now) });
    }
    for (const w of host.workspaces) {
      if (w.status === "archived") items.push({ kind: "workspace", id: w.id, name: w.title, project_name: host.projects.find(p => p.id === w.project_id)?.name, at: Date.parse(now) });
    }
    return envelope({ items });
  }
  const restore = path.match(/^\/(projects|workspaces|sessions)\/([^/]+)\/unarchive$/);
  if (restore && method === "POST") {
    const id = restore[2];
    const entry = host.archives?.find(x => x.id === id);
    if (entry?.kind === "project") {
      host.projects.push({ id, name: entry.name, sources: [], created_at: now, updated_at: now });
    }
    if (entry?.kind === "workspace") {
      if (entry.project_at) return failure("Project archived", 409);
      host.workspaces.push({ id, project_id: entry.project_id!, title: entry.name, root_path: "/workspace/" + id,
        status: "ready", created_at: now, updated_at: now });
      host.bindings.set(id, []);
    }
    for (const row of host.archives ?? []) {
      if (row.kind !== "session" || !(row.id === id || (row.inherited && row.workspace_id === id))) continue;
      host.sessions.set(row.id, {
        runtime: { id: row.id, state: "created", live: false, working: false, created_at: now },
        workspaceId: row.workspace_id, title: row.name, activityAt: now, items: [], pinned: false, archived: false,
      });
    }
    const session = host.sessions.get(id);
    if (session) session.archived = false;
    const workspace = host.workspaces.find(w => w.id === id);
    if (workspace) workspace.status = "ready";
    host.archives = host.archives?.filter(x => x.id !== id && !(x.inherited && x.workspace_id === id));
    for (const row of host.archives ?? []) if (row.project_id === id) delete row.project_at;
    return envelope({});
  }
  // Work Linux runs a daemon that cannot update itself (not a managed install).
  if (path === "/updates" && key === "work") return failure("updates unavailable", 501, "not_implemented");
  if (path === "/updates") return updateResponse(host, method, body);
  // Work Linux runs an older daemon without scheduled tasks.
  if (path.startsWith("/schedules") && key === "work") return failure("Not found", 404, "not_found");
  if (path.startsWith("/schedules")) return scheduleResponse(host, path, method, body);
  // Work Linux runs an older daemon without usage endpoints.
  if (path.startsWith("/usage/") && key === "work") return failure("Not found", 404, "not_found");
  if (path === "/usage/activity") return envelope(usageActivity(url.searchParams));
  if (path === "/usage/sessions") return envelope(usageSessions(host, url.searchParams));
  if (path === "/catalog/sessions" && url.searchParams.get("ids")) {
    const ids = url.searchParams.get("ids")!.split(",");
    // Session 4 is an unpinned Channel conversation.
    const channel = url.searchParams.get("channel") ?? "all";
    return envelope({ query_version: 1, sessions: ids.filter((id) => host.sessions.has(id) && (id !== "session-4" || channel === "all")).map((id) => ({ ...projection(host, id), availability: "ready" })) });
  }
  if (path === "/agents") return envelope(agents);
  if (path === "/agents/codex/prepare") return envelope(agents.agents[0]);
  if (path === "/config/models/favorites") {
    if (method === "GET") await host.favoriteRead;
    const saved = new Map((host.favorites ?? []).map(item => [favoriteKey(item), item]));
    if (method === "PUT") {
      const change = body as unknown as FavoritesChange;
      for (const item of change.items) {
        if (change.action === "remove") saved.delete(favoriteKey(item));
        else saved.set(favoriteKey(item), item);
      }
    }
    host.favorites = [...saved.values()];
    return envelope({ items: host.favorites });
  }
  if (path === "/config/models/test") return envelope({ ok: true });
  if (path === "/config/models") {
    const settings = modelSettings[key];
    if (method === "GET") return envelope(settings);
    const change = body as unknown as SettingsUpdate;
    if (change.revision !== settings.revision) return failure("Revision changed", 409, "conflict");
    if (change.action === "web_search") {
      const search = settings.web_search!;
      if (change.web_search.provider === search.provider && change.web_search.tavily_key === undefined && change.web_search.deepseek_key === undefined) return envelope(settings);
      for (const id of ["tavily", "deepseek"] as const) {
        if (change.web_search.provider === id && !(change.web_search[`${id}_key`] ?? search[`has_${id}_key`])) {
          return failure("The selected provider needs an API key.", 400, "search_api_key_required");
        }
      }
      search.provider = change.web_search.provider;
      if (change.web_search.tavily_key !== undefined) search.has_tavily_key = !!change.web_search.tavily_key;
      if (change.web_search.deepseek_key !== undefined) search.has_deepseek_key = !!change.web_search.deepseek_key;
    } else if (change.action === "default") settings.default_profile = change.profile.name;
    else if (change.action === "delete") settings.profiles = settings.profiles.filter(p => p.name !== change.profile.name);
    else {
      const profile = { ...change.profile, display_name: change.profile.display_name?.trim() || change.profile.name, has_api_key: change.api_key === undefined ? change.profile.has_api_key : !!change.api_key };
      settings.profiles = [...settings.profiles.filter(p => p.name !== profile.name), profile];
    }
    settings.revision = String(Number(settings.revision) + 1);
    return envelope(settings);
  }
  if (path === "/config/profiles") return envelope({ default_profile: modelSettings[key].default_profile, profiles: modelSettings[key].profiles });
  if (path === "/skills")
    return envelope({
      skills: [
        {
          name: "engineering-principles",
          description: "Small, testable changes with clear module ownership.",
          scope: "user",
          enabled: true,
        },
        {
          name: "review-taste",
          description: "Review invariants, maintainability and correctness.",
          scope: "workspace",
          enabled: true,
        },
      ],
      diagnostics: [],
    });
  if (path === "/catalog/navigation")
    return envelope({
      pinned: host.pins,
      projects: host.projects
        .map((p) => ({ kind: "project", id: p.id }))
        .reverse(),
      workspaces: host.workspaces
        .map((w) => ({ kind: "workspace", id: w.id }))
        .reverse(),
    });
  if (path === "/catalog/navigation/pin" && method === "PUT") {
    const item = body.item as { kind: string; id: string };
    host.pins = host.pins.filter(
      (p) => p.kind !== item.kind || p.id !== item.id,
    );
    if (body.pinned) host.pins.push(item);
    return envelope({});
  }
  if (path === "/catalog/sessions" || path === "/catalog/snapshot") {
    if (host.fault === "catalog")
      return failure(
        "Fixture: catalog is temporarily unavailable. Pull to retry.",
        503,
      );
    return envelope({
      sessions: [...host.sessions.keys()].map((id) => projection(host, id)),
      workspaces: path === "/catalog/snapshot" ? host.workspaces : undefined,
    });
  }
  if (path === "/repositories") {
    host.repositories ??= [{ id: "repo-ready", name: "zotigo-ui", remote_url: "https://example.test/zotigo-ui.git", default_branch: "master", canonical_path: "/repositories/zotigo-ui", last_synced_at: now, created_at: now, updated_at: now }];
    if (method === "POST") {
      const repository = { id: `repo-${host.repositories.length}`, name: String(body.remote_url).split("/").at(-1) ?? "repository", remote_url: String(body.remote_url), default_branch: "master", canonical_path: "/repositories/new", last_synced_at: now, created_at: now, updated_at: now };
      host.repositories.push(repository);
      return envelope(repository);
    }
    return envelope({ repositories: host.repositories });
  }
  if (/^\/projects\/[^/]+\/sources\/[^/]+\/branches$/.test(path)) return envelope({ branches: [
    { name: "master", ref: "refs/remotes/origin/master", kind: "remote", is_default: true },
    { name: "feat/mobile-app", ref: "refs/heads/feat/mobile-app", kind: "imported" },
  ] });
  if (path === "/projects" && method === "POST") {
    const project = {
      id: "project-" + (host.projects.length + 1),
      name: String(body.name),
      sources: [],
      created_at: now,
      updated_at: now,
    };
    host.projects.push(project);
    return envelope(project);
  }
  if (path === "/projects") return envelope({ projects: host.projects });
  const projectMatch = path.match(
    /^\/projects\/([^/]+)(?:\/(workspaces|sources))?(?:\/([^/]+))?$/,
  );
  if (projectMatch) {
    const project = host.projects.find((p) => p.id === projectMatch[1]);
    if (!project) return failure("Project missing.", 404);
    if (projectMatch[2] === "workspaces") {
      if (method === "POST") {
        const workspace: CatalogWorkspace = {
          id: "workspace-" + host.workspaces.length,
          project_id: project.id,
          title: String(body.title),
          root_path: "/workspace/" + String(body.title),
          status: "ready",
          created_at: now,
          updated_at: now,
        };
        host.workspaces.push(workspace);
        host.bindings.set(
          workspace.id,
          ((body.sources ?? []) as Array<{ source_id: string }>).map(
            (s) => s.source_id,
          ),
        );
        return envelope(workspace);
      }
      return envelope({
        workspaces: host.workspaces.filter((w) => w.project_id === project.id),
      });
    }
    if (projectMatch[2] === "sources") {
      if (method === "DELETE") {
        project.sources = project.sources.filter(
          (s) => s.id !== projectMatch[3],
        );
        return new Response(null, { status: 204 });
      }
      const source = {
        id: "source-" + project.sources.length,
        project_id: project.id,
        kind: "git" as const,
        canonical_path: body.repository_id ? "/repositories/zotigo-ui" : String(body.path),
        repository_id: body.repository_id ? String(body.repository_id) : undefined,
        last_synced_at: body.repository_id ? now : undefined,
        default_branch: body.repository_id ? "master" : undefined,
        source_key: String(body.path),
        created_at: now,
        updated_at: now,
      };
      project.sources.push(source);
      return envelope(source);
    }
    if (method === "PUT") project.name = String(body.name);
    return envelope(project);
  }
  const workspaceMatch = path.match(
    /^\/workspaces\/([^/]+)(?:\/(sources|retry|archive-preview|archive))?$/,
  );
  if (workspaceMatch) {
    const workspace = host.workspaces.find((w) => w.id === workspaceMatch[1]);
    if (!workspace) return failure("Workspace missing.", 404);
    if (workspaceMatch[2] === "sources") {
      const project = host.projects.find((p) => p.id === workspace.project_id)!;
      const ids = host.bindings.get(workspace.id) ?? [];
      const binding = (source: CatalogProjectDetail["sources"][number]) => ({
        source,
        target_path: workspace.root_path,
        status: "ready",
        branch_name: "feature/mobile",
        base_ref: "main",
      });
      if (method === "POST") {
        const source = project.sources.find((s) => s.id === body.source_id);
        if (!source) return failure("Source missing from project.", 404);
        if (ids.includes(source.id))
          return failure("Source already bound.", 409);
        host.bindings.set(workspace.id, [...ids, source.id]);
        return envelope(binding(source));
      }
      return envelope({
        sources: project.sources.filter((s) => ids.includes(s.id)).map(binding),
      });
    }
    if (workspaceMatch[2] === "archive-preview")
      return envelope({
        workspace_id: workspace.id,
        workspace_title: workspace.title,
        root_path: workspace.root_path,
        worktree_paths: [workspace.root_path],
        dirty_worktree_paths: [],
      });
    if (workspaceMatch[2] === "archive") workspace.status = "archived";
    if (workspaceMatch[2] === "retry") {
      workspace.status = "ready";
      workspace.error = undefined;
    }
    if (method === "PUT") workspace.title = String(body.title);
    return envelope(workspace);
  }
  if (path === "/sources/inspect")
    return envelope({
      kind: "git",
      canonical_path: String(body.path),
      source_key: String(body.path),
    });
  if (path === "/files/capabilities")
    return envelope({ read: true, write: true, list: true, image: true });
  if (path === "/files/list" || path === "/sources/directories") {
    const root = host.workspaces[0].root_path,
      directory = String(body.path || root);
    return envelope({
      path: directory,
      parentPath: directory === root ? null : root,
      entries:
        path === "/sources/directories"
          ? [{ name: "zotigo-ui", path: root, kind: "directory" }]
          : directory.endsWith("/src")
            ? [
                {
                  name: "client.ts",
                  path: root + "/src/client.ts",
                  kind: "file",
                },
              ]
            : [
                { name: "src", path: root + "/src", kind: "directory" },
                { name: "notes.txt", path: root + "/notes.txt", kind: "file" },
                { name: "large.txt", path: root + "/large.txt", kind: "file" },
                {
                  name: "README.md",
                  path: root + "/README.md",
                  kind: "file",
                },
                {
                  name: "preview.png",
                  path: root + "/preview.png",
                  kind: "file",
                },
              ],
      truncated: false,
    });
  }
  if (path === "/files/upload" && method === "POST") {
    if (!host.sessions.has(url.searchParams.get("sessionId") ?? ""))
      return failure("Session missing", 404);
    const uploaded = `/workspace/.attachments/${url.searchParams.get("name")}`;
    if (uploaded.endsWith(".webm") && init.body instanceof ArrayBuffer && init.body.byteLength < 65536) {
      host.videoUpload = {
        path: uploaded,
        dataBase64: btoa(String.fromCharCode(...new Uint8Array(init.body))),
        sizeBytes: init.body.byteLength,
      };
    }
    return envelope({ path: uploaded });
  }
  if (path === "/files/open") {
    const target = String(body.path).startsWith("/")
      ? String(body.path)
      : (body.baseKind === "file" ? String(body.basePath).replace(/\/[^/]+$/, "") : String(body.basePath)) + "/" + String(body.path);
    if (host.videoUpload?.path === target && body.includeVideo && !body.imageOnly)
      return envelope({
        kind: "video",
        file: { ...host.videoUpload, name: target.split("/").at(-1), mediaType: "video/webm", mtimeMs: 1 },
      });
    if (target.endsWith(".png"))
      return envelope({
        kind: "image",
        file: {
          path: target,
          name: "preview.png",
          mediaType: "image/png",
          dataBase64: png,
          sizeBytes: 68,
          mtimeMs: 1,
        },
      });
    const name = target.split("/").at(-1)!;
    const file = host.files.get(name);
    if (!file) return failure("File missing", 404);
    return envelope({
      kind: "text",
      file: {
        path: target,
        name,
        content: file.content,
        contentRevision: String(file.revision),
        mtimeMs: file.revision,
        readOnly: name === "notes.txt",
        sizeBytes: file.content.length,
      },
    });
  }
  if (path === "/files/save") {
    const file = host.files.get(String(body.path).split("/").at(-1)!);
    if (!file) return failure("File missing", 404);
    if (
      host.fault === "save-conflict" ||
      body.expectedContentRevision !== String(file.revision)
    )
      return failure(
        "Fixture: file changed externally; your draft is preserved.",
        409,
        "conflict",
      );
    file.content = String(body.content);
    file.revision++;
    return envelope({
      path: body.path,
      name: String(body.path).split("/").at(-1),
      content: file.content,
      contentRevision: String(file.revision),
      mtimeMs: file.revision,
      readOnly: false,
      sizeBytes: file.content.length,
    });
  }
  if (path === "/channels/connections" || path === "/channels/connections/channel-1" ||
      path === "/channels/conversations" || path === "/channels/conversations/channel-room") {
    if (method === "PUT") {
      host.channelPolicies ??= {};
      host.channelPolicies[path] = String(body.approval_policy ?? "");
      if (path === "/channels/connections/channel-1") {
        if (typeof body.cot_domain === "string") host.cotDomain = body.cot_domain;
        if (body.default_runtime) host.channelRuntime = body.default_runtime as HostState["channelRuntime"];
        if (Array.isArray(body.bind_aliases)) host.channelAliases = body.bind_aliases.map(alias => ({ ...alias, runtime: alias.runtime?.agent ? alias.runtime : undefined }));
      } else if (body.runtime_mode === "inherit") host.groupRuntime = undefined;
      else if (body.runtime_mode === "replace") host.groupRuntime = {
        agent: String(body.agent), profile_name: String(body.profile_name || ""),
        model: String(body.model || ""), reasoning_effort: String(body.reasoning_effort || ""),
      };
    }
    const initialRuntime = host.channelRuntime ?? { agent: "codex", model: "gpt-5.3-codex", reasoning_effort: "medium" };
    const botRuntime = initialRuntime.agent ? initialRuntime : null;
    const aliases = host.channelAliases ?? [{ name: "oncall", target: "workspace-main" }];
    const aliasRuntime = aliases.find(a => a.name === "oncall")?.runtime;
    const runtime = host.groupRuntime ?? aliasRuntime ?? botRuntime ?? { agent: "zotigo" };
    const connection = {
      id: "channel-1",
      approval_policy:
        host.channelPolicies?.["/channels/connections/channel-1"] ?? "auto",
      app_id: "fixture-app",
      allow_chat_ids: [],
      owner_sender_ids: [],
      agent_instructions: "",
      approval_instructions: "",
      review_all_tools: false,
      progress_mode: "auto",
      cot_domain: host.cotDomain ?? "",
      progress_detail: "detailed",
      default_runtime: botRuntime,
      bind_aliases: aliases,
      name: "Development bot",
      provider: "feishu",
      enabled: true,
      status: "connected",
      bot_name: "Zotigo",
      has_secret: true,
    };
    const group = {
      id: "channel-room",
      approval_policy:
        host.channelPolicies?.["/channels/conversations/channel-room"] ??
        "",
      allowed_sender_ids: [],
      profile_name: "",
      model: "",
      reasoning_effort: "",
      agent_instructions_mode: "inherit",
      agent_instructions: "",
      approval_instructions_mode: "inherit",
      approval_instructions: "",
      connection_id: "channel-1",
      chat_id: "engineering",
      display_name: "Mobile client review",
      chat_name: "Engineering",
      chat_type: "group",
      enabled: true,
      session_strategy: "topic",
      workspace_id: "workspace-main",
      progress_detail: "",
      bind_alias: "oncall",
      runtime_mode: host.groupRuntime ? "replace" : "inherit",
      runtime_source: host.groupRuntime ? "group" : aliasRuntime ? "alias" : botRuntime ? "connection" : "workspace",
      ...runtime,
    };
    if (path === "/channels/connections")
      return envelope({ connections: host.fault === "channels-empty" ? null : [connection] });
    if (path === "/channels/conversations")
      return envelope({ conversations: host.fault === "channels-empty" ? null : [group] });
    return envelope(path.endsWith("channel-1") ? connection : group);
  }
  if (path === "/channels/conversations/channel-room/messages")
    return envelope({
      messages: [
        {
          id: "m1",
          sender: { id: "fixture-user", display_name: "Preview user" },
          text: "Please review the reconnect implementation and summarize the changes.",
          created_at: now,
          trigger_status: "accepted",
        },
        {
          id: "m2",
          sender: { id: "fixture-user", display_name: "Preview user" },
          text: "The same conversation is available on my phone.",
          created_at: now,
          trigger_status: "accepted",
        },
      ],
    });
  if (path === "/sessions" && method === "POST") {
    const id = "created-" + host.sessions.size,
      workspace = host.workspaces.find((w) => w.id === body.workspace_id);
    const runtime: ZotigoSession = {
      id,
      state: "created",
      live: false,
      working: false,
      agent: body.agent as "codex" | "zotigo",
      model: String(body.model ?? ""),
      profile: String(body.profile ?? ""),
      reasoning_effort: String(body.reasoning_effort ?? ""),
      working_directory: workspace?.root_path ?? "/scratch/" + id,
      created_at: now,
    };
    host.sessions.set(id, {
      runtime,
      workspaceId: workspace?.id,
      activityAt: new Date().toISOString(),
      title: "New session",
      items: [],
      pinned: false,
      archived: false,
    });
    return envelope(runtime);
  }
  const sessionMatch = path.match(/^\/sessions\/([^/]+)(?:\/(.*))?$/);
  if (sessionMatch) {
    const id = sessionMatch[1],
      action = sessionMatch[2] ?? "",
      session = host.sessions.get(id);
    if (!session) return failure("Session missing.", 404);
    if (!action) return envelope(session.runtime);
    if (action === "runtime/preview" && method === "POST") {
      if (host.fault === "runtime-preview-failed") return failure("Preview unavailable", 409);
      const main = id === "sess_main_agent";
      const source = main ? host.main.current_runtime! : {
        agent: "codex", model: session.runtime.model, reasoning_effort: session.runtime.reasoning_effort,
      };
      const label = (value: MainRuntime) => value.agent === "codex"
        ? `Codex · ${value.model} · ${value.reasoning_effort}`
        : `Zotigo · ${value.profile} · anthropic (api.example.com) · claude-opus-5-5`;
      const direct = main && host.fault !== "runtime-long" && host.fault !== "runtime-rejected";
      host.previewCount = (host.previewCount ?? 0) + 1;
      return envelope({
        source, target: body, source_label: label(source as MainRuntime), target_label: label(body as MainRuntime),
        mode: direct ? "direct" : "summary", visible_messages: direct ? 3 : 19, has_existing_summary: !direct,
        revision: "a".repeat(64), operation_id: String(host.previewCount).padStart(32, "0"),
      });
    }
    if (action === "runtime/cancel" && method === "POST") {
      if (!host.lastHandoff || host.lastHandoff.operation_id !== body.operation_id) return failure("Invalid operation", 409);
      host.cancelledSwitch = host.lastHandoff.operation_id;
      return envelope({ cancelled: true });
    }
    if (action === "triggers") return envelope({ items: [{ id: "notification-1", title: "Build checks", on_fire: "Summarize the build results when the checks finish.", expires_at: "2099-11-12T10:00:00Z", state: host.cancelledNotifications?.has(id) ? "cancelled" : "pending" }] });
    if (action === "triggers/notification-1" && method === "DELETE") {
      (host.cancelledNotifications ??= new Set()).add(id);
      return new Response(null, { status: 204 });
    }

    if (action === "title-suggestion")
      return envelope({ title: "Review mobile host isolation" });
    if (action === "search") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      return envelope({
        hits: session.items
          .filter((item) =>
            item.content?.some((part) => part.text?.toLowerCase().includes(q)),
          )
          .map(({ id, sequence }) => ({ id, sequence })),
        truncated: false,
      });
    }
    if (action === "items/window") {
      if (host.fault === "source-unavailable" && id === "sess_release") return failure("Missing original", 404);
      const index = session.items.findIndex(
        (item) => item.id === url.searchParams.get("message_id") || String(item.sequence) === url.searchParams.get("sequence"),
      );
      if (index < 0) return failure("Message missing", 404);
      return envelope({
        items: session.items.slice(Math.max(0, index - 10), index + 11),
        has_more: index > 10,
        prev_cursor: "",
        next_cursor: "",
      });
    }
    if (action === "read-state" && method === "PUT") {
      const current = session.runtime.read_state ?? {
        version: 1,
        read_version: 0,
        completed_sequence: 1,
        unread: true,
      };
      session.runtime.read_state = body.unread
        ? { ...current, version: current.version + 1, unread: true }
        : {
            ...current,
            read_version: Number(body.read_version),
            unread: false,
          };
      return envelope(session.runtime.read_state);
    }
    if (action === "queue" && method === "GET")
      return envelope({ items: session.queue ?? [] });
    if (action === "queue/resume") {
      for (const item of session.queue ?? []) {
        item.state = "queued";
        item.revision++;
      }
      return envelope({});
    }
    if (action.startsWith("queue/") && action.endsWith("/send") && method === "POST") {
      const item = session.queue?.find(item => item.id === action.slice(6, -5));
      if (!item) return failure("Queued message missing", 404);
      if (item.revision !== body.revision || !item.editable) return failure("Queue changed", 409, "conflict");
      session.queue = session.queue?.filter(value => value !== item);
      return envelope({});
    }
    if (action.startsWith("queue/") && ["PATCH", "DELETE"].includes(method)) {
      const item = session.queue?.find((item) => item.id === action.slice(6));
      if (!item) return failure("Queued message missing", 404);
      if (item.revision !== body.revision)
        return failure(
          "Queue changed. Reopen the message to edit the latest version.",
          409,
          "conflict",
        );
      if (method === "DELETE")
        session.queue = session.queue?.filter((value) => value !== item);
      else {
        item.text = String(body.text);
        if (Array.isArray(body.image_indices)) item.images = body.image_indices.map(index => item.images![Number(index)]);
        item.revision++;
      }
      return envelope({});
    }
    if (action === "queue" && method === "POST") {
      const request = String(body.client_message_id);
      if (!host.sends.has(request)) {
        host.sends.add(request);
        (session.queue ??= []).push({
          id: request,
          sequence: session.items.length + 1,
          type: "message",
          text: String(body.text),
          created_at: now,
          state: "queued",
          revision: 1,
          editable: true,
        });
      }
      return envelope({ status: "accepted", id: request });
    }
    if (action === "translate" && method === "POST") {
      if (
        typeof body.text !== "string" ||
        !body.text.trim() ||
        [...body.text].length > 8000 ||
        !["zh-CN", "en"].includes(String(body.target_language))
      )
        return failure("Invalid selection translation.", 400);
      host.translationRequests++;
      host.lastTranslationText = body.text;
      return envelope({
        text:
          body.target_language === "zh-CN"
            ? "预览翻译：连接始终限定在所选设备。"
            : "Preview translation: the connection stays scoped to the selected device.",
        profile: "fixture-translation",
        model: "fixture-model",
      });
    }
    if (action === "fork" && method === "POST") {
      await host.forkHold;
      const forkId = "fork-" + String(body.request_id);
      if (!host.sessions.has(forkId))
        host.sessions.set(forkId, {
          ...session,
          runtime: {
            ...session.runtime,
            id: forkId,
            working: false,
            forked_from: {
              session_id: id,
              through_turn_id: String(body.through_turn_id),
            },
          },
          title: "Fork · " + session.title,
          items: [...session.items],
          pinned: false,
        });
      return envelope(host.sessions.get(forkId)!.runtime);
    }
    if (action === "items") {
      host.historyRequests++;
      const before = Number(url.searchParams.get("before") ?? Infinity),
        limit = Math.min(
          Number(url.searchParams.get("limit") ?? 50),
          before === Infinity ? 20 : Infinity,
        );
      const selected = session.items.filter((i) => i.sequence < before);
      const slice = selected.slice(-limit);
      return envelope({
        items: slice,
        prev_cursor:
          selected.length > slice.length ? String(slice[0].sequence) : "",
        next_cursor: "",
        has_more: selected.length > slice.length,
      });
    }
    if (action === "events") {
      if (url.searchParams.get("after") === "0") return failure("invalid after cursor", 400);
      const subscribers = host.streams.get(id) ?? new Set();
      host.streams.set(id, subscribers);
      let controller: ReadableStreamDefaultController<Uint8Array>;
      const close = () => {
        if (subscribers.delete(controller)) controller.close();
      };
      const stream = new ReadableStream<Uint8Array>({
        start(value) {
          controller = value;
          subscribers.add(value);
          for (const item of session.items.filter(
            (i) => i.sequence > Number(url.searchParams.get("after") ?? 0),
          ))
            value.enqueue(
              new TextEncoder().encode(
                `event: item\ndata: ${JSON.stringify(item)}\n\n`,
              ),
            );
          init.signal?.addEventListener("abort", close, { once: true });
        },
        cancel() {
          subscribers.delete(controller);
          init.signal?.removeEventListener("abort", close);
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    if (action.startsWith("images/"))
      return new Response(
        Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
        { headers: { "Content-Type": "image/png" } },
      );
    if (action === "title") session.title = String(body.title);
    if (action === "pinned") session.pinned = Boolean(body.pinned);
    if (action === "archive") session.archived = true;
    if (action === "start") {
      session.runtime.live = true;
      session.runtime.state = "running";
    }
    if (action === "runtime" && method === "POST" && body.agent === "zotigo") {
      host.lastHandoff = (body as MainRuntime).handoff;
      if (host.fault === "runtime-rejected") return failure("handoff_failed: provider", 409, "handoff_failed");
      session.runtime.runtime_switching = true;
      await host.runtimeSwitch;
      if (host.lastHandoff && host.cancelledSwitch === host.lastHandoff.operation_id) {
        session.runtime.runtime_switching = false;
        return failure("handoff_cancelled: cancelled", 409, "handoff_cancelled");
      }
      const profile = String(body.profile);
      session.runtime = { ...session.runtime, agent: "zotigo", model: undefined, reasoning_effort: undefined,
        profile, runtime_switching: false, context_usage: undefined };
      publish(host, id, { type: "item", item: display(session.items.length + 1, "profile_changed",
        { profile: { from: "Codex", to: profile } }) });
      return envelope(session.runtime);
    }
    if (action === "codex-settings") {
      session.runtime.model = String(body.model);
      session.runtime.reasoning_effort = String(body.reasoning_effort);
    }
    if (action === "profile") session.runtime.profile = String(body.profile);
    if (action === "approval-policy")
      session.runtime.approval_policy = body.approval_policy as
        | "auto"
        | "bypass_permissions";
    if (action.startsWith("approvals/"))
      publish(host, id, {
        type: "item",
        item: display(session.items.length + 1, "approval_decision", {
          approval: {
            id: "approval-preview",
            decisions: body.decisions as [],
          },
        }),
      });
    if (action.startsWith("interactions/")) {
      const question = session.items.find(item => item.type === "interaction_request" && item.interaction?.id === action.slice("interactions/".length))?.interaction;
      if (!question) return new Response(null, {status: 404});
      const response = {
        ...question,
        status: "resolved" as const,
        answers: body.answers as Record<string, string[]>,
      };
      publish(host, id, {
        type: "item",
        item: display((session.items.at(-1)?.sequence ?? 0) + 1, "interaction_response", {
          interaction: response,
        }),
      });
      return envelope(response);
    }
    if (action === "pause")
      publish(host, id, {
        type: "item",
        item: display(session.items.length + 1, "turn_interrupted", {
          turn: { id: "active-turn", reason: "Paused from mobile preview" },
        }),
      });
    if (action === "messages" || action === "steering") {
      host.lastSubmission = { sessionId: id, body, accepted: false };
      if (host.fault === "send-rejected")
        return failure(
          "Fixture: message rejected. Edit the draft and try again.",
          400,
          "invalid_message",
        );
      try {
        if (body.images !== undefined && !Array.isArray(body.images))
          throw new Error("Images must be an array.");
        for (const image of (body.images ?? []) as Array<{
          data_base64: string;
          mime_type: string;
        }>) {
          if (
            pickedImageInput({ base64: image.data_base64 }).mime_type !==
            image.mime_type
          )
            throw new Error("Declared image MIME does not match actual bytes.");
        }
      } catch (error) {
        return failure(
          error instanceof Error ? error.message : "Invalid image.",
          400,
          "invalid_image",
        );
      }
      host.lastSubmission.accepted = true;
      const request = String(body.client_message_id);
      if (!host.sends.has(request)) {
        host.sends.add(request);
        publish(host, id, {
          type: "item",
          item: display(session.items.length + 1, "user_message", {
            content: [{ type: "text", text: String(body.text) }],
          }),
        });
        const block = "reply-" + request;
        setTimeout(
          () =>
            publish(host, id, {
              type: "delta",
              delta: {
                item_id: block,
                role: "assistant",
                part_type: "text",
                delta:
                  "I’m checking the implementation and keeping the changes scoped to this device…",
              },
            }),
          150,
        );
        setTimeout(() => {
          publish(host, id, {
            type: "item",
            item: {
              ...display(session.items.length + 1, "assistant_message", {
                content: [
                  {
                    type: "text",
                    text: "The change is ready. **Host isolation remains intact**, and the stream resumes from the last durable item.\n\n```diff\n+ await reader.cancel();\n```\n\nNext: validate keyboard and back gestures on your iPhone.",
                  },
                ],
              }),
              id: block,
            },
          });
          publish(host, id, {
            type: "item",
            item: display(session.items.length + 1, "turn_completed", {
              turn: { id: "active-turn", duration_ms: 920 },
            }),
          });
        }, 1000);
      }
      return envelope({ status: "accepted", id: request });
    }
    if (
      [
        "title",
        "pinned",
        "archive",
        "start",
        "codex-settings",
        "profile",
        "approval-policy",
        "pause",
      ].includes(action) ||
      action.startsWith("approvals/")
    )
      return envelope(session.runtime);
    return failure("Unimplemented fixture session action: " + action, 404);
  }
  return failure("Unimplemented fixture endpoint: " + method + " " + path, 404);
};
export const preview = {
  hosts: ["home", "work"],
  beforeFirstMainOpen() {
    const main = hosts.home.main;
    main.choose_initial_approval = true;
    main.enabled = false;
    main.current_profile = "";
    delete main.current_runtime;
  },
  emptyMainConversation() {
    hosts.home.sessions.get("sess_main_agent")!.items = [];
  },
  completeTurn(key: "home" | "work") {
    const host = hosts[key];
    const session = host.sessions.get("session-shared")!;
    const sequence = session.items.at(-1)!.sequence + 1;
    const read = session.runtime.read_state!;
    session.runtime.read_state = { ...read, version: read.version + 1, completed_sequence: sequence, unread: true };
    session.runtime.working = false;
    publish(host, "session-shared", {
      type: "item", item: display(sequence, "turn_completed", { turn: { id: "active-turn" } }),
    });
  },
  holdFork(key: "home" | "work") {
    const host = hosts[key];
    let release!: () => void;
    host.forkHold = new Promise<void>(resolve => { release = resolve; });
    return () => { host.forkHold = undefined; release(); };
  },
  /** Holds the next `action` update request until the returned function is called. */
  holdUpdate(key: "home" | "work", action: string) {
    const holds = (hosts[key].updateHolds ??= new Map());
    let release!: () => void;
    holds.set(action, new Promise<void>(resolve => { release = resolve; }));
    return () => { holds.delete(action); release(); };
  },
  failUpdate(key: "home" | "work", action: string, status = 503) {
    (hosts[key].updateFailures ??= new Map()).set(action, status);
  },
  expireUpdateCheck(key: "home" | "work") {
    const status = hosts[key].update;
    if (status) status.checked_at = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
  },
  waitUpdate(key: "home" | "work", waits: boolean) {
    hosts[key].updateWaits = waits;
  },
  updateCalls(key: "home" | "work") {
    const calls = hosts[key].updateCalls ?? [];
    hosts[key].updateCalls = [];
    return calls;
  },
  lastHandoff(key: "home" | "work") {
    return hosts[key].lastHandoff;
  },
  holdRuntimeSwitch(key: "home" | "work") {
    const host = hosts[key];
    let release!: () => void;
    host.runtimeSwitch = new Promise<void>(resolve => { release = resolve; });
    return () => {
      host.runtimeSwitch = undefined;
      release();
    };
  },
  holdFavoriteRead(key: "home" | "work") {
    const host = hosts[key];
    let release!: () => void;
    host.favoriteRead = new Promise<void>(resolve => { release = resolve; });
    return (items: ModelFavorite[]) => {
      host.favorites = items;
      host.favoriteRead = undefined;
      release();
    };
  },
  /** How many times `path` was requested since the last call; resets the count. */
  takeRequests(path: string) {
    const count = requested.filter((value) => value === path).length;
    requested.length = 0;
    return count;
  },
  appendMarkdown(host: "home" | "work", text: string) {
    publish(hosts[host], "session-shared", {
      type: "delta",
      delta: {
        item_id: "stream-render-regression",
        role: "assistant",
        part_type: "text",
        delta: text,
      },
    });
  },
  fault(host: "home" | "work", fault: Fault) {
    hosts[host].fault = fault;
  },
  disconnect(host: "home" | "work") {
    for (const set of hosts[host].streams.values()) {
      for (const controller of set) controller.close();
      set.clear();
    }
  },
  reset() {
    this.disconnect("home");
    this.disconnect("work");
    hosts.home = makeHost(false);
    hosts.work = makeHost(true);
  },
  snapshot(host: "home" | "work") {
    return {
      main: hosts[host].main,
      fault: hosts[host].fault,
      historyRequests: hosts[host].historyRequests,
      translationRequests: hosts[host].translationRequests,
      lastTranslationText: hosts[host].lastTranslationText,
      lastSubmission: hosts[host].lastSubmission,
      sessions: [...hosts[host].sessions.values()].map((s) => ({
        id: s.runtime.id,
        title: s.title,
        items: s.items.length,
      })),
      activeStreams: [...hosts[host].streams.values()].reduce(
        (count, set) => count + set.size,
        0,
      ),
    };
  },
};


const scheduleNow = () => new Date().toISOString();
let scheduleSerial = 0;
function fixtureSchedules(): import("@zotigo/shared/schedules").Schedule[] {
  const day = 24 * 60 * 60 * 1000;
  const at = (offset: number) => new Date(Date.now() + offset).toISOString();
  return [
    {
      id: "schedule-daily", workspace_id: "workspace-main", target: "new_session", title: "Daily issue summary",
      prompt: "Summarize new GitHub issues and flag anything that blocks the mobile release.",
      cron: "0 9 * * 1-5", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      agent: "codex", model: "gpt-5.3-codex", reasoning_effort: "medium", approval_policy: "auto",
      created_by_session_id: "session-shared", state: "active", next_run_at: at(day / 2),
      created_at: at(-7 * day), updated_at: at(-day),
      runs: [
        { at: at(-2 * day), status: "started", session_id: "sess_api" },
        { at: at(-day), status: "failed", error: "Workspace was not ready." },
      ],
    },
    {
      id: "schedule-into", workspace_id: "workspace-main", target: "this_session", session_id: "session-shared",
      title: "Check reconnect logs", prompt: "Look at the reconnect logs from the last hour and report errors.",
      cron: "30 * * * *", timezone: "UTC", state: "paused", paused_reason: "Session policy changed",
      created_at: at(-3 * day), updated_at: at(-3 * day), runs: [{ at: at(-3 * day), status: "delivered", manual: true }],
    },
    {
      id: "schedule-once", workspace_id: "workspace-review", target: "new_session", title: "Review release notes",
      agent: "zotigo", profile: "review", prompt: "Check the release notes before launch.", state: "active", at: at(day),
      created_at: at(-day), updated_at: at(-day), runs: [],
    },
    ...Array.from({ length: 21 }, (_, index) => {
      const time = at(-(index + 1) * day);
      return {
        id: `schedule-done-${index}`, workspace_id: "workspace-main", target: "new_session" as const,
        created_by_session_id: index === 20 ? "session-shared" : undefined,
        title: `Release check #${21 - index}`, prompt: "Review the release candidate and summarize outstanding issues.",
        state: "completed" as const, at: time, created_at: time, updated_at: time,
        runs: [{ at: time, status: "started" as const, session_id: "sess_api" }],
      };
    }),
  ];
}
function scheduleResponse(host: HostState, path: string, method: string, body: Record<string, unknown>) {
  const items = (host.schedules ??= fixtureSchedules());
  if (path === "/schedules" && method === "GET") return envelope({ items });
  if (path === "/schedules" && method === "POST") {
    const created = {
      id: `schedule-${++scheduleSerial}`, workspace_id: String(body.workspace_id ?? "workspace-main"),
      target: body.session_id ? "this_session" : "new_session", ...body,
      state: "active", created_at: scheduleNow(), updated_at: scheduleNow(), runs: [],
    } as unknown as import("@zotigo/shared/schedules").Schedule;
    items.push(created);
    return envelope(created);
  }
  const match = path.match(/^\/schedules\/([^/]+)(\/run)?$/);
  const schedule = match && items.find(item => item.id === match[1]);
  if (!schedule) return failure("Schedule missing.", 404);
  if (match![2] && method === "POST") {
    const run = { at: scheduleNow(), manual: true, status: schedule.target === "this_session" ? "queued" : "started" } as const;
    schedule.runs.push(run);
    return envelope(run);
  }
  if (method === "PATCH") {
    // Timing is either a one-off time or a cron: setting one clears the other.
    if (body.at) { delete schedule.cron; delete schedule.timezone; schedule.next_run_at = String(body.at); }
    if (body.cron) delete schedule.at;
    // A runtime edit replaces the runtime: fields of the other agent go.
    if (body.agent === "zotigo") { delete schedule.model; delete schedule.reasoning_effort; }
    if (body.agent === "codex") delete schedule.profile;
    Object.assign(schedule, body, { updated_at: scheduleNow() });
    return envelope(schedule);
  }
  if (method === "DELETE") { items.splice(items.indexOf(schedule), 1); return new Response(null, { status: 204 }); }
  return failure("Unsupported schedule request.", 405);
}
