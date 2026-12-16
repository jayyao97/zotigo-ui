# Zotigo UI design and interaction

Use [Apple’s Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines)
as the design reference for Desktop, Web and mobile. These Zotigo conventions
apply to the whole product, including conversations, navigation, settings,
approvals, task management and usage. Use the same names and outcomes everywhere.
Choose controls that fit the available space and input method.

## Shared visual language

- **Hierarchy.** Lead with the object the user recognizes and the decision they
  need to make. Give the primary action visual priority. Keep timestamps,
  technical identifiers and diagnostics secondary. Let people reveal the full
  content of any shortened preview.
- **Type and spacing.** Reuse the client’s type roles, spacing scale and
  semantic colors. Group related controls by proximity. Separate groups with
  space or a subtle divider. Keep text readable when a window narrows or text grows.
- **Surfaces.** Keep content on stable, legible surfaces. Use depth or
  translucency sparingly to distinguish navigation and temporary controls.
  Respect reduced transparency, motion and contrast preferences.
- **Meaning.** Pair status color with a clear label and a distinct symbol
  where helpful. Reserve destructive emphasis for actions with destructive
  consequences. Keep the same status vocabulary in lists, details and notifications.

See Apple’s guidance on [typography](https://developer.apple.com/design/human-interface-guidelines/typography),
[materials](https://developer.apple.com/design/human-interface-guidelines/materials)
and [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility).

## Shared interaction rules

| User intent | Expected behavior |
| --- | --- |
| Switch a view | Show the selection. Use a segmented control for a few mutually exclusive views of the same content. Keep filters and actions separate. |
| Inspect a detail and return | Restore selection, scroll position, filters and unsent text. Return keyboard or assistive focus to the initiating control. |
| Act on a session or device | Name the target and consequence. Keep approval and recovery actions close to the affected item. |
| Wait for work | Show the actual stage. Distinguish submission, execution and verification. Preserve focus and reading position during background updates. |
| Recover from a problem | Distinguish loading, empty, filtered, stale, offline and failed states. Keep useful data visible when possible. Offer a safe recovery path without repeating a write. |

For example, a task missing integration logs should say what is missing on
every client. Desktop can show the assessment alongside the task. A phone can
open a detail screen and return to the same filtered list.

## Platform choices

| Client | Apply the shared design |
| --- | --- |
| [Desktop](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos) | Preserve the resizable workbench, readable conversation column and optional inspector. Support keyboard traversal, visible focus, standard shortcuts and pointer actions. Respect host window conventions. |
| Web | Reuse Desktop components. Adapt to available width, zoom and input capabilities. Collapse panes into reachable navigation on narrow screens. Provide alternatives to hover, preserve browser shortcuts and avoid page-wide horizontal scrolling. |
| [iPhone](https://developer.apple.com/design/human-interface-guidelines/designing-for-ios) | Use a native stack, grouped lists, safe areas, Dynamic Type and comfortably sized touch targets. Offer a visible alternative to gestures. |
| [iPad](https://developer.apple.com/design/human-interface-guidelines/designing-for-ipados) | Adapt to the current window. Allow a sidebar or second pane where it helps. Preserve selection on resize and support touch, pointer and hardware keyboard. |

Implementation references include the [Desktop and Web design system](../.codex/skills/zotigo-codex-design-system/SKILL.md),
[iOS design guide](ios-design.md) and [mobile architecture](mobile-architecture.md#interaction).
Use each client’s existing tokens and components. Native points and CSS pixels
have separate sizing rules.

## Review a change

1. Check the main path with realistic populated content, then empty, loading
   and failure states. Verify the next action is clear without relying on color.
2. Check the affected widths, long labels in English and Simplified Chinese,
   increased text size and the appropriate keyboard, touch and accessibility paths.
3. Navigate away and back, resize and refresh. Verify that drafts, selection
   and focus survive and that a refresh never resubmits work.
4. Inspect screenshots for the affected layouts. State which clients and input
   methods were tested and identify any remaining device checks.
