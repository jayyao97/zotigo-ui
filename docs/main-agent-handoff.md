# Main Agent preview on Mac

The preview is opt-in per daemon. Read [UI and interaction](ui-design.md),
[iOS design](ios-design.md) and the [user guide](usage.md#main-agent-preview)
before changing the flow. The paired daemon checkout contains
`docs/main-agent.md` (product decisions), `docs/zotigod-api.md` (contract)
and `tests/bench/README.md` (isolated opt-in evaluations).

## Pair the checkouts

Use fresh sibling clones named `zotigo` and `zotigo-ui`. The preview branch
is `feat/main-agent` in both repositories. In the UI checkout, verify that the
daemon source matches the exact revision in [daemon-version](../daemon-version).

```sh
git fetch origin feat/main-agent
git switch feat/main-agent
git pull --ff-only
git -C ../zotigo fetch origin feat/main-agent
git -C ../zotigo switch --detach "$(cat daemon-version)"
git -C ../zotigo rev-parse HEAD
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
pnpm --filter @zotigo/mobile typecheck
pnpm --filter @zotigo/mobile test
pnpm --filter @zotigo/mobile export:ios
```

Use a disposable macOS account or isolated test environment with a test
daemon and synthetic sessions. Keep the normal daemon and application data
untouched. Follow the daemon repository's macOS signing instructions for
development builds. To exercise the UI against an already running test host,
use `ZOTIGO_DESKTOP_MANAGE_DAEMON=0 pnpm start:desktop` and select that host.
For the simulator, follow [iOS builds](../mobile/README.md#ios-builds).
Use the [fixture preview](../mobile/tests/preview/README.md) for synthetic
data without a live provider.

## What to verify on Apple platforms

| Area | Exercise | Expected result |
| --- | --- | --- |
| Defaults | Start on an older daemon, then a compatible daemon with all flags off | No assistant shortcut. Compatible host offers Settings. Ordinary sessions work and produce no automatic reviews. |
| Settings | Choose a global profile, enable the assistant, open it twice | One protected session on this host. Summary and review stay off until separately enabled. |
| Startup | Relaunch with the assistant enabled, then with **Open Main Agent on launch** off. Select a project during a slow connection. | Main conversation opens once with the sidebar visible at regular widths. Back on iPhone reveals Home. Opting out restores normal startup. Late replies respect user navigation. |
| macOS | Resize, enter full screen, navigate with keyboard, hide and reopen the window | Native controls remain reachable. Board filters, expanded cards and usage day survive tab changes. Hidden reports stop polling. |
| iPhone | Open Home, task detail, execution session and go back. Repeat with larger text and VoiceOver | Status and next action are readable. Back restores the board. Keyboard leaves the composer reachable. |
| iPad | Use sidebar shortcuts, resize across compact and regular widths, rotate and use Split View | Detail navigation works with touch and hardware keyboard. Drafts and the selected host survive resizing. |
| Reports | Check yesterday, today, a missing token count and a shared review batch | Local dates match the desktop client. Missing usage stays unknown and shared work counts once. |
| Recovery | Switch hosts with identical session IDs, interrupt connectivity, then disable the assistant | No cross-host data. Failed writes are never replayed automatically. No new automatic work after disable. |

Record app and daemon revisions, device and OS, locale, text size, expected
and observed behavior. Keep screenshots and reports outside the source tree.
Linux fixture screenshots exercise React Native Web. Native keyboard, safe
areas, touch, VoiceOver, Hermes bytecode, signing and installation still need
Mac or device validation.

## Boundaries

Desktop and Web share the React workbench. The iOS preview reuses the
existing conversation stack, offers a single day, seven days or cross-date
attention, and shows daily totals by stage. Desktop also has 30-day grouping,
version history and per-turn usage. Keep account settings and authorization
on the daemon. Avoid embedding benchmark cases or language-specific routing
rules in the client. Live benchmarking is separate from installation and CI.
