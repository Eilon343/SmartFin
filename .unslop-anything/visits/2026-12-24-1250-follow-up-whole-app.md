Dr. Unslopovich's diagnosis
Verdict: It now admits when it could not load your savings; it still guesses your billing cycle and presents the guess as yours.
Stack: React 19 + Vite PWA (web app, installable), English/Hebrew with RTL. Profile: web app with source.
Reviewed: the scope of 2026-12-24-1225-whole-app.md. Top tasks: log an expense; see what is left this cycle. Running app, real backend, demo seed plus a throwaway account with a day-10 cycle, a loan and a USD row (since deleted). Code: commit d028465 plus the uncommitted animation work, which landed at 12:44:32, before the first screenshot. 375 light English, 375 dark Hebrew, 1280 light, 640x400 (the layout of 1280x800 at 200% zoom).
Score: 17/24 Outpatient  Task path 3 · Truth 2 · Native fit 3 · States 3 · Access 3 · Specificity 3
Before: 14/24 Admitted  Task path 3 · Truth 1 · Native fit 3 · States 2 · Access 2 · Specificity 3
Caveat: the reviewer also wrote the fixes. No independent reviewer was used.
Performance: Not profiled. First-screen JS (index + money + categories) is about 194 KB gzipped: 314 KB before the fixes, about 150 KB after them, about 44 KB added back with the animation work.

Critical
- frontend/src/context/SettingsContext.jsx:42 When /settings fails on load, the app silently uses day 1. Tested with the saved day set to 10: Settings showed "1" and "This period runs December 1 – December 31", with no error. Changing only the payday there and pressing Save sends day 1 too (Settings.jsx onSave, from code), overwriting the real cycle. -> Keep a failed state; show LoadError with Retry in the cycle card, and disable Save until the real values load.
- A $100 expense counts as ₪100 (open since 17 Dec). The Dashboard row reads "−₪100"; Expenses labels it "USD 100.00" but adds 100 to the shekel total. New web expenses are always shekels, so this affects older or imported rows. -> Needs a decision: convert at a stored rate, or leave them out of totals and say so.

Noticeable
- frontend/src/components/TelegramLinkCard.jsx:36,128 and PasswordCard.jsx:72 When /me fails, Telegram says "Not connected" whether or not it is, and the password row disappears. (Seen with /me blocked; the test account is not linked.) -> Show the same load error as the other cards.
- frontend/src/pages/Dashboard.jsx and Insights.jsx The chosen period is not in the URL, so a reload or shared link returns to the current one. Expenses already does this.

Minor
- frontend/src/pages/Dashboard.jsx:910 "16 days left in the month" on December 24, for a cycle ending January 9. -> "left in this period".
- frontend/src/pages/Loans.jsx:156 "1 loans".
- frontend/src/pages/Loans.jsx:226,255 and Income.jsx:397 Raw dates: "2027-01-15", "Remove Salary (2026-12)?". -> Format them as the other pages do.
- frontend/src/pages/Savings.jsx:284 A failed delete reports in a toast behind the open dialog; Income shows it inside the dialog.

Ask first
- Password reset by email: needs a backend route and email sending. Login points to Google instead.
- USD/EUR handling, above.

Earlier findings
- Gone when re-tested in this visit or the treat visit: empty-account failures, silent failed saves, the pace contradiction, the zero forecast on a new account, blank login, unnamed close buttons, disabled zoom.
- Still open: USD/EUR rows, password reset.

Worth keeping
- Log sheet: amount focused, failed save keeps the value and says why.
- Failed deletes and failed transfer history now say so and leave the data in place.
- Dialog focus: stays inside, Escape closes, focus returns to the button.
- No sideways scroll, clipped text, unnamed controls or contrast failures on nine pages at 640x400.
- Hebrew: no leftover English on nine pages except names and data.

Not checked
- Performance not profiled. Screen reader. Real browser zoom (the equivalent width was used). A full keyboard walk: focus rings were seen on the stops recorded, not on every control.
- Google sign-in, bank sync, Telegram and push: not configured here. 768 and 1920 wide: checked in the treat visit, not again with the animations.
- The animations were not judged as motion.
- Detector: 15 hits, exit 2 (2 noticeable, 13 minor). Both focus-removed hits are false positives: the wrapper shows focus. The reduced-motion hit is covered by a global rule in index.css.

After this visit (same day, fixes on request)
- Fixed and re-tested in the app: the settings fallback (error with Retry in the cycle card, a warning on the five pages that use cycles, no Save until the real days load), the Telegram and password cards, the period in the URL on Dashboard and Insights, "left in this period", "1 loan", and formatted dates on Loans and Income.
- Withdrawn: the Savings failed-delete finding. The dialog does close; it was seen during its closing animation.
- Still open: USD/EUR rows, password reset.
- New strings, both languages (none rewritten): settings_cycle_err_load, cycle_err_banner, settings_tg_err_load, settings_pw_err_load, loan_count_one, dash_day_left, dash_days_left_period, dash_day_left_period.
- The score above was not updated.
