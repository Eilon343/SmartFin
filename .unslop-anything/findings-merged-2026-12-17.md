# SmartFin: merged findings and implementation plan (17 Dec 2026)

Two reviews, merged:
- **[U]** unslop-anything: code, the detector, and screens against a mock API (375/1280, dark/light, EN/HE). `.unslop-anything/findings-2026-12-17.md`
- **[X]** ui-ux-pro-max: screens against the real backend and seed data (375/1280, dark, EN). `docs/ux-review-2026-12-17.md`
- **[U+X]** both found it.

✓ = new [X] claim I checked in the code and confirmed.

**Correction to [U]:** "23 vs 24 days left" was produced by my mock's invented `days_left`. With the real backend both read 14. Dropped.

---

## P0: wrong information, or a task you can't finish

| # | Finding | Where | Src |
|---|---|---|---|
| 1 | "Download report" does nothing: a "Generating CSV…" toast, no file | Insights.jsx:703 | U+X |
| 2 | Amount can't be entered by keyboard (a div with "tap to edit"); no instant keyboard on the phone | LogTransaction.jsx:110 | U+X |
| 3 | Empty amount "−₪0" renders as "−NO" | LogTransaction.jsx:~130 | U+X |
| 4 | Save is enabled with no amount; no inline reason | LogTransaction.jsx:186 | X ✓ |
| 5 | Every toast shows a green check, failures included, gone in 2.4 s | Toast.jsx:23, Dashboard.jsx:1055–1085 | U+X |
| 6 | Categories total compares all spend (incl. unbudgeted) with budgeted limits → full red bar vs "0 over budget"; "at risk" double-counts | Categories.jsx:295–296, 340–358 | X ✓ |
| 7 | Categories heading uses today's calendar month, not the cycle; no period picker | Categories.jsx:343 | X ✓ |
| 8 | "+1011.4% vs same time last month": % change on a net balance near zero | Dashboard.jsx:700, 802 | X ✓ |
| 9 | Same number in two roundings on one card (₪9,436.5 vs ₪9,437); 12 separate money formatters | Dashboard.jsx:742/750; 12 `fmt` helpers | U+X ✓ |
| 10 | Desktop sidebar nav and Sign out are `<div onClick>` | Layout.jsx:190, 206 | U+X |
| 11 | Sheet, modal and drawer don't move, trap or return focus; unlabeled close buttons; amount input `outline:none` | ui/BottomSheet, Modal, Drawer; LogTransaction.jsx:111, 123 | U+X |
| 12 | Failed category load is silent; the expense saves uncategorised | LogTransaction.jsx:48 | U+X |
| 13 | Insights donut legend cuts names to one letter; two slice pairs share a colour | Insights.jsx | U+X |
| 14 | Loans empty copy says "a detected repayment above" when nothing is above | I18nContext.jsx:40 | X ✓ |
| 15 | Welcome tour says "Tap + on any screen"; desktop has no + | I18nContext.jsx:173, Layout.jsx:272 | U+X |

## P1: friction, by area

**Log sheet**
- 16. No date field, so you can't back-date [X]
- 17. 15 alphabetical chips, and the names differ from the Categories page; no suggestion from the description [X]
- 18. ↑ Expense / ↓ Income arrows read backwards [X]
- 19. Income logged from the sheet uses the calendar month, not the cycle (LogTransaction.jsx:76; business logic) [U+X]

**Navigation and shell**
- 20. Phone tabs are Home/Cats/Subs/Invest; Expenses and Insights are hidden in the hamburger; on Expenses no tab is highlighted [U+X]
- 21. Greeting shown twice on the phone [U+X]
- 22. Floating + is 36 px and covers the chart, cards and Expenses header buttons [U+X]
- 23. 6-page what's-new tour over the Dashboard for returning users [U+X]
- 24. Active nav indicator is detached at the far edge [X]
- 25. Theme toggle in 3 places, Sign out in 2 [X]
- 26. No `document.title` per route; focus not moved on route change ✓ [X]
- 27. Placeholder logo (gradient "S") and the "PERSONAL FINANCE OS" tagline [U+X]

**Dashboard**
- 28. Lists every category, ₪0 ones included (14 cards, about 4,400 px on the phone) [X]
- 29. 16 equal-weight cards, cards inside a card; the hero isn't the number people act on [U+X]
- 30. Desktop transactions show the date and category twice (Dashboard.jsx:597) [U+X]
- 31. Savings goal names cut off; subscription names wrap to 3 lines at 1280 [U+X]
- 32. Projection callout uses a coloured edge stripe [U]

**Expenses**
- 33. No search or filter [X]
- 34. 10/5-per-page pagination, a tiny pager, swipe-to-page (clashes with system back-swipe) [X]
- 35. KPI cards push the list to the second screen on the phone; "Avg per transaction" and "Bank sync 0" add little [X]
- 36. Red trash and pencil on every row; delete goes through a confirm modal instead of undo [X]
- 37. Every row says "17.12.2026" [X]
- 38. Every category pill is the same indigo [X]

**Categories / Subscriptions / Savings / Loans / Insights / Settings**
- 39. Three period-picker styles; two pages have none; Income titles a list with raw "2026-12" [X]
- 40. Categories: ₪0 categories get equal space; the biggest unbudgeted spender has no "Set budget" [X]
- 41. Budget bars turn red at 80%, the same red as over budget (ProgressBar.jsx:2) [U+X]
- 42. Subscriptions timeline has no labels, amounts or today marker [X]
- 43. A paused subscription still says "next on the 8th"; inline Hebrew in the JSX (Subscriptions.jsx:286) ✓ [X]
- 44. Savings: two Add buttons, the summary ring repeats the goal ring, a bare "+", 16 px icons [X]
- 45. Loans: KPI cards of zeros on the empty state [X]
- 46. Insights: the written insights sit below the fold; redundant "insight" pills; "WD/WE"; "Burn rate"; "0% lower" [X]
- 47. Insights chart axis text too small; legend wraps [U+X]
- 48. Settings: one long page, two save models, fake-looking settings, three primary buttons, bank sync 5th [X]
- 49. `window.confirm` in Settings.jsx:318, TelegramLinkCard.jsx:87 and Savings.jsx:498 ✓ [X]

**Language and accessibility**
- 50. Hard-coded English: the log sheet, bottom nav, greeting, "Navigate/Quick", "Category Budgets", toasts, theme toggle [U+X]
- 51. RTL not mirrored: physical left/right, chevrons, English dates in chips [U+X]
- 52. No Hebrew font loaded [U+X]
- 53. Light-theme contrast: emerald 3.77, amber 3.19, indigo 3.85, input borders 1.28 [U+X]
- 54. `user-select: none` on the whole page [U+X]

## Design system (the overhaul)

- 55. Everything is a bordered card; no hierarchy [U+X]
- 56. 23 font sizes, mostly 11–13.5 px; headings dimmer than body [U+X]
- 57. Template tells: tracked capitals, grey subtitles that repeat the title, icon tiles on every row, middle dots, greeting as the page title [U+X]
- 58. Sparkles for 10 unrelated things [U+X]
- 59. Category colours collide with the status colours [U+X]
- 60. The light theme is inverted dark, not designed [U+X]
- 61. 892 inline styles, 81 raw hex colours in JSX [U+X]
- 62. Motion: `transition: all`, hover lifts, no reduced-motion fallback [U+X]
- 63. No shared EmptyState [X]

## Hygiene

- 64. Fonts loaded from Google in a "privacy-first" app [U+X]
- 65. `package-lock.json` out of sync [U+X]
- 66. Copy: "1 sources", "Shufersal — weekly run", "Monthly burn", "Over pace by" with no context, "Dark mode — easy on the eyes" [U+X]

## Where the two reviews differ, and my pick

- **Type scale.** U: 5 steps; X: 12/14/16/20/28/44. **Take X.** The 16 px body suits a phone.
- **Category colours.** U: neutral icons; X: one muted, colour-blind-safe 8-hue palette used everywhere. **Take X.** Categories need telling apart in the donut, pills and lists.
- **Phone nav.** U: Home/Expenses/Insights/Savings; X: Home · Expenses · [+ Log] · Insights · More. **Take X.** It also solves the covering +.
- **Donut.** X replaces it with a ranked bar list. **Take X** (8+ categories).
- **Hero.** Both: safe-to-spend per day plus the projection range. Agreed.

---

# Implementation plan

Each phase ends checked at 375 and 1280, dark and light, EN and HE, keyboard only, against the **real backend with the demo seed** (the recipe in docs/ux-review-2026-12-17.md, not my mock), plus the detector and `record.js --check`. One PR per numbered step.

## Phase 0: decisions (before code)
Changes to navigation, controls, gestures or business logic need your OK:
- A. Phone nav → Home · Expenses · [+ Log] · Insights · More; sidebar grouped, with a "Log transaction" button (#20, #22)
- B. Remove the duplicate theme toggle and Sign out from the sidebar footer (#25)
- C. Expenses: tap a row to edit, delete with Undo instead of a confirm, remove swipe-to-page, continuous day-grouped list (#34, #36)
- D. What's-new: a dismissible banner instead of the 6-page tour (#23)
- E. Log sheet: add a date field; income from the sheet uses the cycle (#16, #19, business logic)
- F. Export: real CSV of the month's transactions, or remove the button (#1)
- G. New features: Expenses search and filters (#33), Settings restructure (#48), self-hosted fonts (#64)
- H. Logo: wordmark direction

## Phase 1: truth and blockers (P0, small and independent)
1. Log sheet: real amount input, "−NO" glyph, Save disabled until valid, category-load error with Retry (#2–4, #12)
2. Toast tones (success/error/info), `aria-live`, errors persist with Retry (#5)
3. Categories: budgeted-vs-budget total, the unbudgeted line, "at risk" = 80–100%, cycle heading (#6, #7)
4. Dashboard: absolute difference instead of % on net; one rounding (#8, #9)
5. Sidebar `NavLink` + button; shared focus-trap hook for sheet, modal and drawer; labelled close buttons (#10, #11)
6. Insights export per decision F; Loans empty copy; welcome copy or a desktop Log button (#1, #14, #15)

## Phase 2: foundations
7. Tokens: colour roles for both themes (light designed separately, ≥4.5:1 text, ≥3:1 borders), the 12/14/16/20/28/44 type scale, spacing, radius, focus ring, reduced motion; a Hebrew font; `user-select` only on controls (#53, #54, #56, #60, #62, #52)
8. Primitives: `Money` (one formatter, replacing all 12), `Text`, `Button`/`IconButton`, `ListRow`, `Stat`, `EmptyState`, `PeriodPicker` (URL `?period=`), `ConfirmDialog` replacing `window.confirm` (#9, #39, #49, #63)
9. Category palette: 8 muted, colour-blind-safe hues, separate from status colours; ProgressBar green/amber/red at <80 / 80–100 / >100 with text (#41, #59)
10. i18n sweep plus logical properties and chevron mirroring; per-route `document.title` (#50, #51, #26, #43)

## Phase 3: shell and log sheet
11. Sidebar (groups, Log button, active indicator, wordmark); phone top bar shows the page name; bottom bar per decision A (#20–22, #24, #25, #27)
12. Log sheet redesign: amount first, date chip, top-6 chips by use plus "More", −/+ labels (#16–18)

## Phase 4: pages, in order of use
13. Dashboard: safe-to-spend hero plus range; budgeted categories only, sorted by % used; fewer surfaces; fix the duplicate tx meta and truncation (#28–32)
14. Expenses: one summary line, search and filters, day-grouped list, row edit with Undo (#33–38)
15. Categories: sort by risk, "Set budget" inline, collapse ₪0 categories (#40)
16. Subscriptions: an "Upcoming" list instead of the unlabeled timeline; paused state (#42, #43)
17. Savings: one Add, pace per goal, "Add money" (#44)
18. Insights: written insights on top, ranked bar list instead of the donut, readable axes, copy (#13, #46, #47, #58)
19. Loans, Income: EmptyState, the period picker (#45, #39)
20. Settings: sections, auto-save cycle days, day picker (decision G) (#48)

## Phase 5: finish
21. Light theme and RTL pass across every page; motion cleanup; copy fixes (#60, #51, #62, #66)
22. Update docs/CLAUDE.md "Design guidelines" with the new tokens, type scale, primitives and nav; regenerate package-lock (#65)
