# iOS design in Zotigo

Use this guide alongside [Zotigo UI design and interaction](ui-design.md)
when building or reviewing a screen in the React Native client.
[Apple’s Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines)
set the direction. The component choices, spacing scale, target sizes and review
checklist below are Zotigo conventions. The Desktop and Web clients share the
information hierarchy, with their own controls and input behavior.

## Start with the decision

Write down the question the screen should answer. For a task board, that
question is “What needs me now?” A useful first screen shows the goal, the
reason for attention and the next action. A receipt ID helps investigate an
issue later. Keep it in the detail view.

| Situation | Default presentation | On demand |
| --- | --- | --- |
| Session waiting for approval | Goal, “Waiting for approval”, Open session | Request and approval controls in the original session |
| Successful execution with missing evidence | Goal, missing material and a reason for attention | Handoff, execution outcome and full assessment |
| Several sessions share one goal | One entry for the goal, number of receipts and the most urgent state | Individual sessions and their results |
| User revised a goal | Latest goal and current status | Earlier versions, instructions and costs |
| Nothing matches a filter | Explain the current scope and keep filters available | Clear the filter or change the day |
| Connection failed | Explain what could not load and preserve the last useful view | Retry the read without repeating an action |

Keep the common action easy to reach. Put secondary actions one level deeper.
See [Designing for iOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-ios)
and the [mobile interaction model](mobile-architecture.md#interaction).

## Navigation and layout

- Use the native stack for destinations people may revisit. Back should restore
  the previous selection, scroll position and draft. Keep device identity visible
  wherever an action could affect another host.
- Use the existing bottom sheet for a short choice. A longer creation flow can
  use a page sheet with a clear way to finish or cancel. Keep destructive
  actions separate and describe what will change.
- Keep a picker and its confirmation in one sheet. Close dismisses the
  picker. Back returns to the previous step with its selection intact.
  On the final step, place Back at the leading edge and a specific action
  like Switch at the trailing edge. Keep both reachable when text grows,
  and let details scroll below. Long-running work should remain visible
  in its conversation after the sheet closes.
- Start with one vertical list on compact widths. Use the available window
  width to choose a sidebar or a second pane on iPad. Preserve selection during
  rotation, resizing and keyboard changes. Align model sheets in the detail
  pane to their source column, using the composer for conversations and
  the settings list for Main Agent. Keep global sheets centered in the
  window. Respect the safe area once at the
  owning container. Check the final row above the home indicator and composer.
- Use a segmented control for a small set of mutually exclusive views of the
  same content. Give the segments comparable widths and short labels. Show
  the current status and time range in separate pickers. An alert shortcut
  that spans dates must state that scope and restore the previous filters on exit.

Apple guidance covers [layout](https://developer.apple.com/design/human-interface-guidelines/layout),
[segmented controls](https://developer.apple.com/design/human-interface-guidelines/segmented-controls)
and [sheets](https://developer.apple.com/design/human-interface-guidelines/sheets).

## Components and visual hierarchy

Use [theme.ts](../mobile/src/theme.ts) and [the shared primitives](../mobile/src/components/ui.tsx).
The following values describe the current theme. Change the tokens centrally.

| Element | Zotigo implementation |
| --- | --- |
| Type | System font. Use title for screen hierarchy, body for user content, callout for secondary actions and footnote or caption for metadata. Preserve font scaling. |
| Spacing | Use the 4, 8, 12, 16, 24 and 32 point scale. Start with 16 points of horizontal inset and 8 points between related elements. Increase the space between groups. |
| Shape | Use the existing 8, 12, 16 and 22 point radii. Reserve pills for compact choices and status indicators. |
| Lists | Use ListGroup and ListRow with a separator between related items. Put a second control in the accessory slot so it has a separate touch target. Virtualize long lists. |
| Actions | Use Action for explicit verbs, Chip for compact choices and EmptyState when there is no content. Use one prominent action per screen. |
| Surfaces | Use background, surface and elevated roles. Keep long text on a stable opaque background. Let system navigation and controls supply platform materials where available. |
| Status | Pair color with a label and, where useful, a distinct symbol. A result can still need verification. Reserve destructive styling for destructive actions. |

Use [typography](https://developer.apple.com/design/human-interface-guidelines/typography)
to distinguish content from metadata. Follow [Apple’s material guidance](https://developer.apple.com/design/human-interface-guidelines/materials)
when controls float over scrolling content. Avoid stacking glass effects on task cards.

## Touch and accessibility

- Keep each interactive target at least 44 × 44 points in the iOS client.
  The icon can be smaller. Ensure neighboring hit areas do not overlap.
  Desktop uses pointer sizing. Touch Web uses CSS pixels and requires separate testing.
- Give each control an accessible name, role and current state. Use actual
  task or session names when repeated buttons would otherwise sound identical.
  Keep decorative symbols out of the reading order. Offer a visible alternative
  for long press or swipe.
- Check Dynamic Type through accessibility sizes. Let text wrap and move
  controls below it before shrinking the text. Full content must remain
  reachable from any bounded preview. Test long English labels and Chinese
  text without spaces.
- Aim for at least 4.5:1 contrast for normal text and 3:1 for large text.
  Verify muted timestamps on the actual composited surface. Check Increase
  Contrast, Differentiate Without Color, Reduce Transparency and Reduce Motion.
- With VoiceOver, verify focus after navigation, dismissal and background
  refresh. Announce important changes once. Routine polling should preserve
  focus and stay quiet.

See [Apple’s accessibility guidance](https://developer.apple.com/design/human-interface-guidelines/accessibility).

## Review before shipping

1. Exercise populated, empty, loading, offline, stale and failed states. Verify
   that a missing usage count stays unknown and an interrupted turn remains visible.
2. Check a compact phone, a larger phone and a resized iPad window. Include
   the keyboard, long titles, accessibility text sizes and both supported locales.
3. Run the [mobile preview checks](../mobile/tests/preview/README.md) and inspect
   the populated screenshots. Run the checks in [mobile/AGENTS.md](../mobile/AGENTS.md).
4. Record the platforms actually tested. Browser previews cover layout and
   interaction. An iOS export checks bundling. Use a simulator or device for
   safe areas, native navigation and keyboard behavior, and a device for
   final VoiceOver and touch testing.
