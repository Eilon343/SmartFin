Dr. Unslopovich's diagnosis
Verdict: The money maths is careful and honest, but logging an expense can't be done by keyboard, a failed save shows up with a green check, and a Hebrew user gets the main task in English.
Stack: React 19 + Vite PWA (web app, installable), Hebrew/English with RTL. Profile: web app with source.
Reviewed: app shell (sidebar, mobile top bar, bottom nav, drawer), Dashboard, Log transaction sheet, first-run welcome, Login. Top tasks: log an expense; check where this cycle stands. From code only: the stack was not running (no SmartFin containers up).
Score: 13/24 Admitted  Task path 2 · Truth 2 · Native fit ~1 · States ~3 · Access ~2 · Specificity 3
Performance: Not profiled. Static leads: three Google Fonts families (Inter, JetBrains Mono, Noto Sans) loaded at startup; Dashboard.jsx is a single 1,286-line page that re-renders as a whole on every load.

Critical
- components/LogTransaction.jsx:110 The amount is a `<div onClick>`; the `<input>` only appears after a click. A keyboard or screen-reader user can't reach it, so they can't log a transaction at all. On a phone it takes a tap to show the field before the keyboard opens. -> Render a real `<input inputMode="decimal" autoFocus>` with a label all the time, styled as the big number. Drop the click-to-edit toggle.
- components/ui/Toast.jsx:23 The toast always shows a green `check-circle-2`. Dashboard.jsx:1059, 1069 and 1085 send failure messages through it ("Failed to contribute — please try again"), so a failed save looks like a success and disappears after 2.4 s. -> Give Toast a `tone` prop (success/error icon and colour) and `role="status"`. Show errors that need action inline, or keep them up until dismissed.
- components/Layout.jsx:190, 206 The desktop sidebar nav items and Sign out are `<div onClick>`: you can't tab to them, open them in a new tab or middle-click them. -> Use `<NavLink to>` for the nav items and `<button>` for Sign out.
- components/LogTransaction.jsx:123 The amount input sets `outline: 'none'` with nothing to replace it; components/LogTransaction.jsx:111 the sheet's close button has no `aria-label`. -> Add a focus ring from the palette and `aria-label` on the close button. The sheet, Modal and Drawer also need focus moved inside when they open and returned to the trigger when they close (components/ui/BottomSheet.jsx, Modal.jsx, Drawer.jsx).

Noticeable
- Hard-coded English in a bilingual app, on the core task: everything in LogTransaction.jsx ("Log a transaction", "tap to edit", "Description", "Category", "Save transaction", "Failed to save."), the bottom nav labels at Layout.jsx:29–32 ("Home", "Cats", "Subs", "Invest"), Layout.jsx greeting() and "Navigate", "Quick", "Personal Finance OS", "Category Budgets" (Dashboard.jsx:1206), the Dashboard toasts (1055–1085), and the theme toggle labels. -> Move them into I18nContext in both languages. "Invest" is also not what the page is called ("Savings & Investments").
- components/LogTransaction.jsx:48 A failed category fetch is swallowed (`.catch(() => {})`), and the chips are hidden when the list is empty, so the expense saves uncategorised without telling anyone. -> Show "Couldn't load categories, retry" in place of the chips.
- components/WelcomeModal.jsx (copy at I18nContext.jsx:173) The tour says "Tap + on any screen to log something by hand". On desktop there is no + : the FAB is `mobile-only` (Layout.jsx:272), and the only way in is a 32 px "Add" button on Expenses (Expenses.jsx:322). -> Add a "Log transaction" button to the sidebar or page header on desktop, or correct the copy.
- Layout.jsx:228 + Dashboard.jsx:1186 On mobile the greeting appears twice: once in the top bar ("GOOD MORNING / name") and again as the Dashboard title. It takes the top of the screen above the numbers people opened the app for. -> Drop it from one of them; the Dashboard title could be the cycle name and days left.
- index.css:419 On mobile the primary action (+) shrinks from 52 px to 36 px with a 15 px icon, below the 44 px touch guideline. -> Keep it at least 48 px.
- index.css:87 `user-select: none` on body: you can't select or copy amounts, merchant names or descriptions anywhere in a web app. -> Limit it to controls and the nav.
- Light-theme contrast: emerald text #059669 on white is 3.77:1 and amber #d97706 is 3.19:1. Both are used for 11 px bold text ("₪120 left", the budget state, chips). Dark indigo #6366f1 on the card is 3.85:1. Input borders in light are 1.28:1 against the input background, so the fields barely read as fields. -> Darken the text tokens for light (for example emerald #047857, amber #b45309) and raise `--line-2`.
- Hebrew type: Inter and Noto Sans (Latin) have no Hebrew glyphs, so Hebrew falls back to whatever the system has, beside Inter digits. That puts two typefaces on one line. -> Load a Hebrew family with real weights (Noto Sans Hebrew, Heebo, Assistant) or use system-ui for Hebrew.
- RTL physical sides: `.sidebar border-right` (index.css:116), `.drawer right:0 / border-left` (:268), `.fab right` (:450, :419), `.big-num .ccy margin-right` (:194), drawer buttons `textAlign:'left'` (Layout.jsx:302), Savings.jsx:285 `marginRight`, and the `chevron-right` on category cards that doesn't mirror. -> Switch to logical properties (`border-inline-end`, `inset-inline-end`, `margin-inline-end`, `text-align: start`) and flip the chevron under `[dir=rtl]`.
- Sparkles as the house icon in 10 places: the Insights nav, "Smart Insights", the welcome intro, "Auto-detected" chips, the forecast and the push test button. It is the generic AI-feature tell, and here it marks things that aren't the same kind of thing. -> Use specific icons (lightbulb/chart for insights, wand or radar for auto-detected) and drop it from the welcome page.

Minor
- index.css:489, 224, 304 and Layout.jsx:236: 11 px tracked capitals for every section label, field label and table head, and above the greeting. On Hebrew text `uppercase` does nothing, so the two languages get different visual hierarchies. -> Keep caps for table heads only; make labels sentence-case 12–13 px.
- Budget bars turn rose at 80% (ProgressBar.jsx:2), the same colour as over budget. "Close to the limit" and "over" look the same. -> Use amber up to 100%, rose only when over.
- LogTransaction.jsx:166 `transition: 'all .15s'`; index.css:345 and :464 hover lift on cards and the FAB; Skeleton and Toast animations have no reduced-motion fallback. -> Name the properties and add `prefers-reduced-motion`.
- LogTransaction.jsx:144 Placeholder "e.g. Shufersal — weekly run": the em dash in interface copy. -> "e.g. Shufersal, weekly shop".
- index.css:1 Fonts load from Google on every launch, in an app whose PRD sells "privacy-first, no public exposure". -> Self-host them via the PWA build.
- Plus 4 more polish items (the logo is a gradient "S" tile, "personal finance OS" tagline, `.btn` has no explicit `:focus-visible` in the palette, Toast has no `aria-live`).

Ask first
- Layout.jsx:28 Mobile navigation is a bottom bar and a hamburger. The bar holds Categories, Subscriptions and Savings, while Expenses (the list you check after logging) and Insights sit in the drawer. -> Consider Home / Expenses / Insights / Savings in the bar, with the rest in the drawer. This changes where frequently used controls live, so it's your call.
- LogTransaction.jsx:76 Income logged from the sheet is stamped with the calendar month (`new Date().getMonth()`), while the rest of the app counts by financial cycle. For a user with anchor day 10, income logged on the 5th lands in a different period from the one the Dashboard shows. This is business logic, so it's flagged rather than changed.

Worth keeping
- Dashboard tells "failed" apart from "empty": an error page with a reason and Retry when there's no data, and a stale-data banner when a refresh fails over old figures (Dashboard.jsx:1101, 1175). That's rare and right.
- Login: real labels, `autocomplete`, `inputMode`, `dir="ltr"` on email/password, inline errors with `aria-describedby`, a live password-length meter instead of an error after the fact.
- Numbers use `dir="ltr"`, tabular figures and a cycle range under the picker, so "September" isn't left ambiguous.
- `<html dir lang>` follows the language; the tour animation mirrors under RTL; skeletons match the real layout.
- The palette is a dark-first, emerald-on-ink identity with meaning on colour (in/out/save). It isn't the generic white-card-blue-accent look.

Not checked
- Running app: no screenshots at 375/768/1280/1920, dark/light, 200% zoom or Hebrew. Everything visual above is from code and marked by file and line; Native fit, States and Access are estimated (~).
- Keyboard walk-through, screen reader, and the DOM probe: not run.
- Performance: not profiled.
- Pages outside scope: Expenses, Income, Categories, Subscriptions, Savings, Loans, Insights, Settings. The detector ran on them, but their hits weren't verified one by one.
- Detector: ran on frontend/src with --platform web (exit 2, 67 hits). Hits not listed above were checked and dropped as false positives or covered by a listed finding (e.g. scrim `onClick` divs, `.dot` used as a real legend).

## Addendum: seen running (same day)
Ran the real frontend (Vite) against a mock API with sample data; 1280 and 375 wide, dark and light, English and Hebrew. Backend, bank sync and real data not exercised.

Confirmed on screen, new:
- Insights "Download report" shows "Generating CSV report…" and nothing is generated (Insights.jsx:703 only sets a toast). Critical, truth.
- Insights donut legend truncates category names to one letter ("C…", "U…") at 1280. Critical, clipped value.
- Dashboard Savings goals truncate names ("Eme…", "Jap…") at 1280; subscription names wrap to three lines in the 3-column row.
- Same screen says "23 days left in the month" (header) and "for the remaining 24 days" (safe to spend).
- The net position shows "₪9,436.5" big and "₪9,437" in the sentence under it.
- Desktop transactions repeat date and category: the mobile meta line has an inline display:flex that beats the class that hides it (Dashboard.jsx:597).
- Log sheet empty amount "−₪0" reads as "−NO": letter-spacing −2 at 48px fuses the ₪ into the 0.
- The what's-new tour (6 pages) opens over the Dashboard for a returning user.
- Hebrew: "GOOD AFTERNOON", "Category Budgets", the bottom nav and "Restaurants" stay English; chevrons point right in RTL; dates in chips ("Dec 16") stay English; the + button stays on the right and covers card content.
- Mobile: greeting twice (confirmed); the + overlaps the spending chart and budget cards.
