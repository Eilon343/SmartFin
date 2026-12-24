# Animation plans

Written at commit `7415f60` from the motion audit of 24 Dec 2026. Each plan stands alone.

| # | Plan | Severity | Status |
|---|---|---|---|
| 001 | [Keep the page on screen while it refreshes](001-keep-content-during-refresh.md) | HIGH | DONE |
| 002 | [Make every pressable surface respond to a press](002-press-feedback.md) | MEDIUM | DONE |
| 003 | [Apply hover styles only on devices that hover](003-hover-only-where-hover-exists.md) | MEDIUM | DONE |
| 004 | [Play the chart entrance once per page per session](004-play-chart-entrance-once.md) | MEDIUM | DONE |
| 005 | [Fold rows on Subscriptions, Income and Loans](005-fold-rows-on-other-lists.md) | LOW | DONE |
| 006 | [Fold the category picker in the log sheet](006-log-sheet-height.md) | LOW | DONE |
| 007 | [Let a quick flick turn the tour page](007-tour-flick.md) | LOW | DONE |

All seven are merged into `ux-overhaul`.
Review added two things to 001: Subscriptions also ignores older responses, and Retry after a
failed first load shows the skeleton again on all three pages.

## Order

Run them in number order, 001 to 007.

- 003 after 002: both edit `index.css`, and once hover styles are gone from touch devices, press
  feedback is the only response to a tap.
- 004 after 001: both edit `Categories.jsx`.
- 005 **requires** 001: until then a skeleton replaces the list and nothing can fold.
- 002, 003, 005 and 006 all edit `index.css`, so run those one at a time. Line numbers shift after
  each: find rules by selector.
- 007 shares no files with the others and can run at any time.

## Found but not planned

- A toast that replaces another with the same text gives no visible sign that it is new (its timer
  does restart, since `3df9666`).
- Theme change fades the page background while cards switch at once (`index.css:128`).
- Curve typed by hand in CSS, and unused `@keyframes spin`.
