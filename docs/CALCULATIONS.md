# SmartFin — How every number the user sees is calculated

Source of truth for the math behind the Dashboard, the Insights page, and the weekly summary.

**Every forecasting formula lives in `backend/src/services/forecastMath.js`** — a pure module
with no DB, no clock and no config reads. Controllers fetch rows and shape responses; they do
not do arithmetic. Read that module's header before changing any of it: it records which
estimators were rejected and why. `tests/math/pnl_math.test.js` imports it directly, so the
formulas under test are the formulas that ship.

The rest is derived from `expenseController.js` (P&L, budgets, summary), `insightsController.js`,
`incomeController.js`, `savingsController.js`, `frontend/src/pages/Dashboard.jsx`,
`frontend/src/pages/Insights.jsx`, and `services/weeklyScore.js`.

---

## 0. The period — read this first

**Every figure below is scoped to the user's financial CYCLE, not to a calendar month.**

A cycle runs from their `cycle_anchor_day` — the day their credit-card settlement leaves the
bank — to the day before the next one. For a user charged on the 10th, the period called
"September" is **10 Sep – 9 Oct**. This is the point: spending on 3 September was already
paid off by the 10 September charge, out of the previous period's salary, so counting it
against September's income spliced the tail of one financial period onto the head of the
next and reported the sum as one month.

`backend/src/services/cycle.js` is the single definition, mirrored for the bot in
`bot/app/services/cycle.py`. Nothing else may derive a boundary. It provides:

| | |
|---|---|
| `resolveCycle(key, settings)` | `{ start, end, last_day, days, income_month }` |
| `currentCycleKey(settings)` | the only source of "what period is it now" |
| `anchorShiftDays(settings)` | `anchor − 1`, the SQL date shift (below) |
| `incomeMonthOf(key, settings)` | which `income.month` funds a cycle |

Three consequences worth holding onto:

- **The key is still `YYYY-MM`** — the month a cycle *starts* in. So `?month=` is unchanged,
  and all the month-keyed arithmetic (`pastMonths`, `monthsBetween`, the decay) is untouched.
- **`D` is not 30, and not "days in the month".** Feb 10 → Mar 9 is 28 days; Mar 10 → Apr 9
  is 31. Cycle length is inherited from the calendar underneath it.
- **Bucketing a row into its cycle is one SQL shift**:
  `DATE_FORMAT(DATE_SUB(created_at, INTERVAL {anchor−1} DAY), '%Y-%m')`. Moving the anchor
  onto the 1st makes the ordinary month truncation yield the cycle key, and
  `DAY()` of the same shifted date is the day's index *within* its cycle. Exact only for an
  anchor that exists in every month, which is why the setting is restricted to **1–28**.

Income is read by its `income.month` tag. The salary day is the second setting that maps the
tag to a cycle, key to key: with `salary_day ≥ anchor` a cycle takes its own start month; below
the anchor it takes the next one (anchor 10 / payday 5: the cycle 10 Sep – 9 Oct is funded by
October's salary, paid Oct 5).

For a payment with a known date the tag is **derived from that date** (`income.counted_on`,
`services/incomeCycles.js`): imported rows, rows logged for a day, and rows from the bot. A
salary that repeats monthly and is paid up to 5 days before the boundary counts in the cycle of
its payday, so a payday brought forward past a weekend does not put two salaries in one cycle.
A payment the bank calls a salary (משכורת) needs no history for that: it goes by the payday set
in Settings.
`counted_on` is NULL when the user picked the month, and then the tag is left alone.

**Today is the Israeli date** (`cycle.todayISO`, `todayISO`'s twin `today_local` in the bot). The
containers run on UTC, where it is still yesterday until 02:00 or 03:00. Rows logged in those
hours are stamped with the Israeli day (`nowForSql`).

**Defaults are `anchor = 1`, `salary_day = 1`**, under which a cycle is exactly the calendar
month, the shift is 0, and `income_month` is the key itself — so every formula below reduces
to what it was before cycles existed. `tests/backend/cycle.test.js` pins that identity.

---

## 0.1 Notation

| Symbol | Meaning |
|---|---|
| `d` | days of the cycle elapsed (0 for a future cycle, `D` for a past one) |
| `D` | length of the queried cycle, in days |
| `S_d` | actual **variable** spend so far this cycle, excluding `is_virtual` |
| `μ` | historical mean of the quantity, decayed over the lookback |
| `w` | credibility weight, `d_eff / (d_eff + K)` with `K = 10` and `d_eff = (1 − ρ) × D` |
| `w_i` | share of a typical week's spend falling on weekday `i` (0 = Sunday) |
| `ρ` | share of the cycle still ahead, seasonality-aware |

Where the prose below says "month" it means this period — that is what it means to the person
reading the dashboard. Where it matters that the period is not a calendar month, it says so.

**Lookback is 6 months with a 2-month half-life** (`LOOKBACK_MONTHS`, `LOOKBACK_HALF_LIFE`).
Longer than the old flat 3 months, so there is more data; decayed, so it still tracks a real
change in habits. The denominator remains `months_with_data` everywhere.

---

## 1. P&L — `GET /api/pnl?month=YYYY-MM[&as_of_day=N]`

`expenseController.getPnL`. One request returns both an **actuals** figure and a **forecast** figure.

### Inputs

| Field | Query | Notes |
|---|---|---|
| `fixed_sum` / `variable_sum` | `expenses` for the month, `is_virtual = FALSE`, grouped by `categories.is_fixed` | NULL category → treated as **variable** |
| `subscription_total` | `subscriptions` active + not paused, **only those still to be charged** | see below |
| `savings_allocation` | `expenses` where `is_virtual = TRUE` | actual transfers into savings goals |
| `fixed_income` | `income` where `type='fixed' AND month = ?` | `income.month` is a `YYYY-MM` column, not a date |
| `variable_actual` | `income` where `type='variable' AND month = ?` | |
| `variable_avg` | same, one row **per month** over the previous 6 | per-month rows, not a pre-averaged total — the decay weighting and the forecast range both need the individual months |
| `variable_expense_avg` | `expenses`, variable-only, non-virtual, per month over the previous 6 | the prior the credibility weighting blends toward; same fixed/variable split as the current month or it would not be comparable to `S_d` |
| `dow_weights` | `expenses` grouped by `DAYOFWEEK`, over the previous 6 months | 7 weights summing to 1, shrunk toward flat |

Expenses are dated by `created_at`, so any importer must set it explicitly from the source date.

### The two headline numbers

```
current_net_pnl   = (fixed_income + variable_actual) − total_expenses − savings_allocation
forecasted_net_pnl = projected_income − projected_expenses − commitments_ahead − savings_allocation
commitments_ahead  = subscription_total + installments_ahead + loan_payments_ahead + scheduled_ahead + fixed_ahead
```

- **`current_net_pnl` is actuals only.** Subscriptions are deliberately *not* subtracted here — they represent money that hasn't moved yet, and including them broke the month-over-month delta (a past month always scores 0 subscriptions, so the current month looked artificially worse).

### Income projection

```
projected_income = received + stillExpected(income of the last cycles)
```

`services/expected.js`. A payer that pays about once a cycle is followed on its own: once its
payment is in, nothing more is expected from it; until then the whole amount is, up to 10 days
past its usual day. Only what does not repeat is treated as a flow, for the share of the cycle
still ahead, and never past a usual cycle's total.

This replaced `received + μ_income × (D − d)/D`, which spread a salary evenly over the days: on
day 6 of a month whose ₪15,000 salary had already arrived it expected another ₪12,000.

`fixed_ahead` applies the same function to fixed-category bills (rent not paid yet) that no
subscription, loan or installment already accounts for.

### Expense projection (credibility weighting)

Applies when `month` is the current month (`d` = today) or a future one (`d` = 0). Under the MTD
clamp or for a past month, `projected_expenses = total_expenses`.

```
projected_expenses = fixed_sum + projected_variable

run_rate_remaining   = S_d × ρ / (1 − ρ)      ← this month's own pace
hist_remaining       = μ_var × ρ              ← this user's habit
d_eff                = (1 − ρ) × D            ← elapsed days, seasonally weighted
w                    = d_eff / (d_eff + K),  K = 10
projected_variable   = S_d + w × run_rate_remaining + (1 − w) × hist_remaining
```

`d_eff` equals `d` under flat weights. It exists because the run-rate divides by the seasonal
share `1 − ρ`: a calendar-day weight left a quiet first day with a large multiplier and only one
day's damping.

Fixed categories (`categories.is_fixed`) are not run-rated; what is still to be paid of them is
`fixed_ahead`. Rows that paid a subscription, a loan or an installment are left out of `S_d` and
of `μ_var` too, wherever they are filed: they are counted as commitments.

**One-off spending** (`expenses.one_off = TRUE`, a car for example) counts in full in its own cycle's
actuals and appears once in the projection, but it is not a pace: it is left out of `S_d`, `μ_var`,
the standard deviation, the day-of-week shape, the Insights target and curve, the weekly score and
the pace alerts. Its cycle still counts as history. `pnl.one_off` reports what the total holds of
it (`spent`, `loans`, `items`), and the dashboard says so under the figures.

**A loan paid out is not income.** It becomes a negative one-off expense in Loans
(`services/loanPayout.js`), either because the bank's wording says so or because the user did
(`POST /income/:id/loan`). It therefore offsets the purchase it paid for, and the repayments carry
the cost afterwards, so neither is counted twice. A repayment enters `loan_payments_ahead` only
from the loan's first date (`loans.next_payment_date`) and until its last payment, entered or
estimated from the balance (`services/loanSchedule.js`).

Two estimators were rejected, in opposite directions:

- **The naive run-rate** `(S_d / d) × D`, which this replaced. On day 2 it turned one ₪400
  grocery run into a ₪6,000 month. Its variance goes as `D/d`, so it was loudest exactly when it
  knew least. `MIN_DAYS_FOR_FULL_PROJECTION = 5` was a patch over this — it damped days 1–4 and
  then stopped, leaving the estimator just as noisy on day 6. Both are gone.
- **Pure historical accrual** `S_d + μ × (D − d)/D`, proposed as "Bayesian shrinkage" in the
  mathematical review. It shrinks nothing: every remaining day is forecast at the historical
  average regardless of what this month is doing, so a user spending triple their usual rate for
  twenty days would get a forecast that never says so.

Properties, each pinned by a test in `tests/math/pnl_math.test.js`:

- continuous and monotone in `d` — no boundary anywhere in the month
- at `d = D` the remaining share is 0, so the projection lands **exactly** on actuals
- a single day's leverage is bounded under any weights: `S_d` enters the remainder as
  `S_d × ρD/((1−ρ)D + K)`. Under flat weights that is `S_d × (D−d)/(d+K)`, so at d=1 the
  multiplier is 30/11 rather than 30
- with `S_d = 0` it returns the historical expectation, which is the right answer on the 1st —
  the old code short-circuited to ₪0 and told the user to expect a free month
- with **no history at all** `w = 1`: there is no prior to blend toward, and shrinking a new
  user toward a μ of zero would forecast that they are about to spend nothing

### Subscriptions — forecast, not ledger

`subscription_total` counts only subscriptions whose charge is **still ahead**:

- future month → all of them
- current cycle → those with no matching bank row yet (`services/committed.js`): due later, or due
  up to 7 days ago when earlier charges show it is one the books do receive. A charge that posts
  a few days early is not counted again, and one that posts late does not disappear meanwhile
- past month → **0**

A subscription more than 7 days past its day with no row is reported in `missing_charges`, and the
dashboard asks about it. Because it is forward-looking, it is **never pro-rated** by the MTD clamp, and it belongs only to `forecasted_net_pnl`.

The same rule drives the bot: the daily subscription job writes no generated `[Subscription]` expense row for users with an active bank connection (`has_active_bank_sync`); users without sync still get the generated row.

### The MTD clamp (`?as_of_day=N`)

Used for fair cycle-vs-cycle comparison — days 1–8 of this cycle against days 1–8 of the last, so a completed previous cycle doesn't look better simply because it's complete. `N` is a day index **into the cycle**, not a day of the month: on the 12th with an anchor of 10 we are 2 days in, and asking for day 12 of the previous cycle would compare 2 days against 12. It is clamped to `[1, D]` of the *queried* cycle, which handles the 28-vs-31 spread cycles inherit from the calendar.

Two clamping mechanisms, because the tables differ:

- **Expenses & savings transfers** have a real `created_at`, so they are clamped in SQL (`created_at < cycle.start + N DAY`). The clamp is a shorter window, not a different query — which is what collapsed the old MTD/full SQL pairs into one each.
- **Income** counts when it arrived by day `N` (`counted_on`, or the salary day for a month-tagged
  row). It used to be pro-rated by `N / D`, which compared a whole salary with a fifth of one.

Under MTD, `projected_expenses = total_expenses` (no run-rate) and `forecasted_net_pnl = current_net_pnl − commitments_ahead`.

### The actuals window stops at today

The expense query reads the whole cycle but splits it at tomorrow: rows dated up to today
are **actuals** (`total_expenses`, `current_net_pnl`, the projection's `spentToDate`); rows
dated later in the cycle are **`scheduled_ahead`**, which joins `commitments_ahead`. One
query returns both sums, so the positional query order every getPnL test mocks is unchanged.

An expense row may legitimately carry a future date. Card sync imports each installment
payment dated to the month it belongs to, and the scraper returns some of them before that
month arrives. Counted as actuals, that money read as already spent: it inflated
`total_expenses` and `current_net_pnl` (actuals only) and seeded the variable projection,
which compounded it.

It must not be dropped either. `installmentsAhead` projects only the payments **after** a
plan's last imported one — the module's own counted-once rule — so an imported future
payment appears in no projection; this row is its only record. A first version of this fix
capped the window and stopped there, which removed those payments from the forecast
entirely. The split keeps every payment counted exactly once: as a commitment until its
date, as an actual after it.

A past cycle is unaffected: every date in it is behind us, so the split is its end and
`scheduled_ahead` is 0. Under the MTD clamp the read stops at the clamp, so it is 0 there
too.

**Budgets deliberately differ.** `getBudgets` still reads to the cycle's end, so a dated
future payment counts against its category budget now. That is the useful behaviour for an
envelope — the money is committed, and a budget that ignored it would let the category be
overspent with no warning until the charge lands. So a category's `spent` can exceed its
share of `total_expenses` by exactly its part of `scheduled_ahead`.

### Day-of-week seasonality

Seven weights summing to 1, one per weekday, each a per-day **rate** (total ÷ how many such days
the window held — a 6-month window does not contain an equal number of each weekday) shrunk
toward the flat 1/7 by `DOW_PRIOR_STRENGTH = 10` day-observations.

`ρ`, the share of the month still ahead, is the sum of `w_i` over the remaining calendar days
divided by the sum over all of them. With flat weights this reduces exactly to `(D − d)/D`, so a
user with no history has no separate code path.

Weights are per **day-of-week**, not per day-of-month as the review proposed. 31 weights from a
3-month history is ~6 observations each — almost entirely noise. 7 weights get ~26 each, and
day-of-week is what actually carries the effect the review wanted to capture (weekend clustering).

### Forecast range

```
σ = sqrt((σ_expense × ρ)² + (σ_income × ρ)²)
forecast_low / high = forecasted_net_pnl ∓ σ
```

`σ_expense` and `σ_income` are the **unweighted sample** standard deviations of the monthly
totals across the lookback (unweighted deliberately: the decay exists to track a moving mean,
but the spread wanted here is how much this user's months differ from each other at all).

Only the unspent part of the month is uncertain, hence the `ρ` scaling. Income and expense
uncertainty are added in quadrature; summing them linearly would overstate the band by ~40%.

**Both fields are `null` below two months of history, and for any month that is not live.** A
range the user cannot rely on is worse than no range — it is the same false precision as a bare
point estimate, wearing a confidence interval. The Dashboard shows the point estimate alone when
they are null.

### Safe to spend per day

```
headroom = projected_income − total_expenses − subscriptions_ahead − savings_allocation
safe_to_spend_per_day = headroom / (D − d)
```

Plain days, not seasonality-weighted days: a weighted figure would be larger before a weekend and
smaller after it, which is arguably more accurate and definitely unusable — the user needs a
number they can hold in their head. `null` on the last day and for past months. Negative headroom
means the month is already committed past its income, and the Dashboard reports the overshoot
rather than a negative allowance.

---

## 2. Dashboard (`frontend/src/pages/Dashboard.jsx`)

Loads 7 endpoints in parallel via `Promise.allSettled` (partial failure degrades gracefully rather than blanking the page).

### Net Position card

- **Big number** = `current_net_pnl`, one decimal.
- **Forecast callout** = `forecasted_net_pnl`, colored emerald/rose on sign.
- **Month-over-month chip.** The dashboard fires a *second* `/pnl` call for the previous month. When viewing the live cycle it appends `&as_of_day=<cycle day>` (not the day of the month), so the comparison is same-length-window. `diff = current_net_pnl − prev.current_net_pnl`.
  `safePctChange()` guards the ratio: `prev == null → N/A`, `prev == 0 && curr == 0 → 0.0%`, `prev == 0 && curr ≠ 0 → N/A` (never a fake Infinity or 100%).
- **In / Out / Save row** = `total_income_actual`, `total_expenses`, `savings_allocation`.
- **Trend sparkline** is computed **client-side** from the `/expenses` list, not from an API: expenses bucketed by **day of the cycle** (skipping `is_virtual`), then **cumulative**. The boundaries come from `cycle_start`/`cycle_end` on the `/pnl` response rather than being re-derived in the browser — the client cannot know the anchor day independently, and two definitions of the period in one codebase is one too many. For the live cycle it stops at today; for a past one it runs to the last day. So the line only ever rises.

### Category budget cards — `GET /api/budgets`

`getBudgets` returns one row per budget *plus* one row per category with no budget (`no_budget: true`) *plus* an `Uncategorized` row if null-category spend exists. All expense sums exclude `is_virtual`.

**Carry-over** is replayed month by month from the budget's `created_at` month up to the requested month:

```
for each earlier month m:
    leftover = (limit + carry) − spent(m)
    carry    = clamp(leftover, 0, limit) # deficits do NOT roll forward; capped at one limit
effective_limit = monthly_limit + carry
remaining       = effective_limit − spent_this_month
pct_used        = spent / effective_limit
```

Bar tone thresholds (frontend `ProgressBar.tone`): green < 50%, amber 50–80%, rose > 80%.

### Income card — `GET /api/income/summary`

Fixed and variable **actuals** for the month, grouped by `source`. Note: despite the function's doc comment, this endpoint does **not** average variable income — the `getPast3Months` helper at the bottom of `incomeController.js` is dead code. Averaging happens only inside `/pnl`.

### Subscriptions mini-card

Pure client-side sum of non-paused subscription amounts. This is a *catalogue* total (every active subscription), which is intentionally different from `pnl.subscription_total` (only charges still ahead this month).

### Savings card

`pct_complete = saved_amount / target_amount`, computed backend-side and only for non-ongoing goals; ongoing/investment goals have `target_amount = NULL` and show no percentage. A deposit writes a virtual expense **and** bumps `savings_goals.saved_amount` in one transaction — which is why savings appears in `savings_allocation` but never in spending totals.

---

## 3. Insights page — `GET /api/insights?month=YYYY-MM`

`insightsController.getInsights` returns per-category totals (current / previous month / typical cycle), a daily array, weekend-vs-weekday averages, `budget_total`, and the momentum chart's `pacing_target` + `ideal[]`.

- **Typical cycle per category** (`three_mo_avg`, which keeps its API name so a cached PWA keeps working): the same 6-cycle decayed mean the P&L uses, from `fx.categoryHabits`. The denominator is the cycles the **user** was active, so a category that was silent in one of them counts ₪0 there and the categories sum exactly to the user's decayed total. A cycle counts only if its variable spending spans 14 days, and the earliest cycle's variable spending is scaled up to a whole cycle because the user usually joined part-way through it.
- **`daily[]`** is indexed 1..`days_in_cycle`, day 1 being the anchor day. For the live cycle, days after today are `null` (not `0`) — this is what makes the momentum line stop at today instead of crashing to the floor.
- **`budget_total`** = sum of **all** `budgets.monthly_limit` for the user (not filtered by category being in use). Reported for the budgets UI; it is **no longer** the pacing target.
- **`ideal[]`** is indexed 1..`days_in_cycle` like `daily[]`, and is computed server-side. The frontend used to rebuild this curve from `dow_weights`; it now draws what it is given, so there is one implementation rather than two to keep in step.

### Donut — "where the money went"

Per-category `spent` for the month, zero-value categories dropped, sorted descending. Center shows the grand total, or the hovered/pinned slice with its delta vs the **previous month** (`(spent − prev_spent) / prev_spent`).

### Momentum chart — pacing

The cumulative line is **all** of a month's spending, so the target has to be too.

```
per category:  contribution = budget_limit if the user set one, else three_mo_avg
pacing_target.total    = Σ contribution over every category (incl. Uncategorized)
pacing_target.fixed    = Σ contribution over categories.is_fixed
pacing_target.variable = total − fixed

cumulative[d] = running sum of daily[1..d]
ideal(d)      = fixed × fixedShare(d) + variable × elapsedShare(d)
over_under    = cumulative[today] − ideal(today)
```

The green area is actual cumulative spend; the dashed line is the ideal pace. `over_under > 0` →
"over" chip in rose. The y-axis maxes at `max(target, peak) × 1.05`.

**One rule, not a branch: budget where the user stated an intention, habit where they did not.**
This replaced `budget_total > 0 ? budget_total : three_mo_avg_total`, which paced *all* spending
against the sum of only the limits the user happened to set. Anyone budgeting groceries but not
rent was charged for their rent against a target that never contained rent — on the demo account,
"over pace by ₪5,837" for a month that was ~₪700 over on the budgeted categories.

The alternative fixes were rejected: **narrowing the line to budgeted categories** would have made
the chart disagree with the donut and the page total beside it; a **coverage threshold** that falls
back to `three_mo_avg_total` when budgets cover "most" spending needs a magic number and makes the
target jump discontinuously as the user crosses it.

`three_mo_avg_total` is still the answer for a user with no budgets — but as a *consequence* of the
rule rather than a separate path: with nothing budgeted, every category contributes its typical
cycle and the sum is exactly `three_mo_avg_total`. `budget_total` is still reported, and is still
the sum of every limit; it is no longer the target.

**The two halves are paced on different clocks**, and this is what the fix to `dow_weights` left
outstanding. `dow_weights` excludes `is_fixed` categories on purpose (§3, and it is correct — rent
on the 1st is a day-of-**month** event that buried the real Fri/Sat signal), so the ideal curve's
*shape* was variable-only while its target and the cumulative line were not. The whole target,
rent included, was smeared evenly across the month while the actual rent landed on day 1, and
every user with a fixed cost read "over pace" from the 1st until roughly the 20th no matter what
they did. So:

- `elapsedShare(d)` — day-of-week seasonality — paces the **variable** half, which is the only
  spending those weights were ever measured from.
- `fixedShare(d)` — the cumulative share of historical **fixed** spend by **day of the cycle**, over the
  same 6-month lookback — paces the **fixed** half. Not shrunk toward uniform, unlike
  `dow_weights`: the review's objection to day-of-month weights (31 noisy parameters) is about
  discretionary spending, and fixed charges are the opposite case — a handful of near-deterministic
  direct debits on the same date every month. Shrinking would re-smear the rent this exists to
  place. With no fixed history it returns `d/D`, which is what the chart drew before.

Both shares reach 1 at month end, so `ideal(D)` lands exactly on the target and the curve is
monotone throughout.

Two earlier changes from the original `target × (d − 1)/(D − 1)` still stand:

- **The off-by-one is gone.** The old form made `ideal(1) = 0`, so anyone who bought a coffee on
  the 1st was flagged "over pace" before the month had really started. Day 1 now gets its own
  day's worth.
- **It is a curve, not a line.** `dow_weights` makes the variable half climb faster across a
  weekend than across a Tuesday. With no history the backend returns seven equal weights and it
  draws straight, so there is no separate empty state to design for.

The chart's subtitle names the target and what it is made of — "₪X from your budgets, plus ₪Y of
typical spending in categories you haven't budgeted", or "no budgets set, so the target is your own
typical monthly spending". `₪3,400 target` on its own was ambiguous even when the number was right.

### Trend bars — this month vs typical month

Per category: `delta = spent − three_mo_avg`, `deltaPct = delta / three_mo_avg` (or a flat +100% when there is no history but spend exists). Rows sort by `deltaPct` descending; bar width is `|deltaPct| / max|deltaPct|` scaled to half the track, drawn left (green, down) or right (rose, up) from a center axis. The bar is **relative**, not absolute — the widest bar is whichever category moved most, so a small category can dominate visually.

### Smart insight cards

1. **Burn rate** — `daily_avg = total_spent / cycle_day`, then the day the typical cycle's total would be reached: `cycle_day + ceil((avg_total − total_spent) / daily_avg)`, capped at cycle end.
2. **Top category** — largest `spent`, with its percent delta vs its own typical cycle.
3. **Weekend habit** — `(weekend_daily_avg − weekday_daily_avg) / weekday_daily_avg`. Weekend is **Friday + Saturday** (`getDay() === 5 || 6`), matching the Israeli week, and averages are per-day (sum ÷ number of days of that kind elapsed), not per-total.
   The card is **suppressed** unless at least 2 weekend days and 3 weekday days have elapsed and
   the weekday average is non-zero (`weekend_days_elapsed` / `weekday_days_elapsed` in the
   response). A percentage between two daily averages explodes when the denominator is near
   zero, and early in a month one weekend against a quiet Monday produced a confident-looking
   "+900% on weekends" that meant nothing. The absolute ₪/day gap is now shown alongside the
   percentage for the same reason.

---

## 4. Weekly summary (`services/weeklyScore.js`, Sundays 08:30 Israel time)

Reports the Sunday-to-Saturday week that just closed, to users with a linked Telegram chat.

```
week_total     = SUM(expenses in the closed week), is_virtual = FALSE, variable categories only
monthly_target = pacing_target.variable, for the cycle holding the week's last day
expected       = monthly_target / D × 7
ratio          = round(week_total / expected, 2)
```

Grades: ≤0.80 Well under 🟢 · below 1.00 Under 🔵 · 1.00 Right on pace 🔵 · ≤1.20 Above 🟡 · else
Well above 🔴. A negative `week_total` is a net refund week.

- **`monthly_target` is one formula, not a branch.** With no budgets it is the decayed variable
  habit (§3). With budgets it mixes them in, and the message says "target" instead of "usual".
- **The week is closed.** Sunday 08:30 follows the 07:00 bank sync. Seven consecutive days hold
  every weekday once, so `expected` needs no `dow_weights`.
- **Fixed costs are excluded on both sides.** Rent lands in one week, so including it graded
  the calendar rather than the user.
- **Not enough history** is shown when `pacing_target.variable` is 0, or when there is no usable
  cycle and budgets do not cover every category with spending. One budget must not become the
  target for spending it never covered.
- **Pending card charges are a footnote, not part of the total**, and approximate: a charge that
  settled under a different amount is a new row, so its old pending row can linger.
- `users.weekly_score_sent_for` stops a restart resending a week. A blocked or missing chat (403,
  400) is not retried. Any other failure retries every 15 minutes until Sunday ends, so an outage
  does not cost anyone their week.

---

## 5. Cross-cutting rules

- **Virtual expenses** (`is_virtual = TRUE`, savings transfers) are excluded from `getSummary`, `getBudgets`, the P&L expense buckets, **every query in `insightsController`**, and the weekly summary — and subtracted separately as `savings_allocation`. Moving money into a savings goal is not spending it; any new query over `expenses` needs this filter.
- **Fixed vs variable** (`categories.is_fixed`) exists purely for forecasting: fixed costs are never run-rated to month-end.
- **Rounding** is applied once at the response boundary (`Math.round(x * 100) / 100`), never mid-formula.
- **Averaging denominators are the months the user has data**, never a hard-coded window length. A category inside a user uses that same denominator, not its own count of non-zero months: a silent category spent ₪0 that cycle.
- **Uncertainty is never fabricated.** Where a figure cannot be defended it is `null`, not zero and not a guess: `forecast_low`/`forecast_high` below two months of history, `safe_to_spend_per_day` on the last day of the month, the weekend card below its elapsed-day thresholds.
- **Currency formatting** puts the sign before the symbol (`−₪221`) and wraps values in U+200E LTR marks so Hebrew RTL layout doesn't reorder them.

---

## 6. Known inconsistencies worth knowing about

1. ~~**Momentum target vs actual budgets.**~~ **Fixed** — see §3. The target was
   `budget_total`, the sum of the limits the user happened to set, while the cumulative line
   summed *all* spending; the two sides were never over the same set of categories. It was
   recorded here as structural, and it wasn't: the target is now built per category, taking the
   budget where there is one and the typical cycle where there isn't, which covers exactly the
   categories the line sums. The same change split the ideal curve into a fixed half paced by
   day-of-month and a variable half paced by day-of-week, which removed the second, quieter
   version of the same mismatch — the whole target being smeared evenly across a month whose rent
   lands on the 1st.
2. **Dead code**: `getPast3Months` in `incomeController.js` is unused — the summary endpoint
   returns actuals only, despite its comment claiming it averages variable income.
3. **The dashboard sparkline is still computed client-side** from `/expenses`, while the Insights
   momentum line comes from the server's `daily[]`. They now agree numerically (both exclude
   `is_virtual`, both include uncategorized), but they remain two code paths that must be kept
   in step by hand.

---

## 7. What changed in the 2026-08 math overhaul, and why

Prompted by `SmartFin_Mathematical_Review.md`. The review was right about two things, wrong
about two, and missed three real bugs.

**Accepted:**
- The `max()` income floor really was biased and is gone (§1, income projection).
- The naive run-rate really did need replacing — though with credibility weighting, not the
  review's own formula, which gives zero weight to the current month's pace.
- `ideal(d)` really was off by one.
- The weekly ratio really was skewed by the day it ran on. The first fix did not resolve this, because Saturday counts as 7 elapsed days; moving to a closed week (§4) did.

**Rejected:**
- **The "day-5 discontinuity" did not exist.** The old code blended `S + (naive − S) × d/5`, and
  at d=5 that weight is exactly 1.0, so the two branches met. The review described the doc's
  phrasing rather than the code. The estimator was still worth replacing, for the reason above.
- **The weekend div-by-zero did not crash.** `Insights.jsx` already guarded it. The metric was
  fragile rather than broken, and is now gated on elapsed-day counts instead.
- **MTD pro-rating stayed accrual**, until the comparison itself turned out to be the problem: see §1.
- **Per-day-of-month seasonality weights** were replaced with per-day-of-week. 31 parameters
  from a 3-month history is noise.

**Found during the work, in neither document:**
- Insights counted savings transfers as spending, in every one of its queries.
- Insights silently dropped uncategorized spend from `total_spent` while `daily[]` included it,
  so a single response contradicted itself.
- The bot's week started on the wrong day and did not filter `is_virtual`.
- `tests/math/*` re-implemented the formulas instead of importing them and had already drifted
  from the app — the JS copy subtracted subscriptions from `current_net_pnl`, which the
  controller deliberately does not. They tested rejected behaviour and passed the whole time.
  This is why the math now lives in one pure module that the tests import.

## What the totals leave out, and how the app says so

`GET /api/data-health`, shown at the top of the dashboard and in Settings:

| | |
|---|---|
| `unconverted` | foreign amounts with no published rate. They count as 0 (`original_amount` keeps the sum), never as shekels |
| `failed_imports` | bank rows that could not be imported |
| `stale_connections` | nothing received for 48 hours |
| `left_out` | bank rows kept out on purpose: card settlements whose purchases are listed, and moves between own accounts |

## What the app asks about

`GET /api/review` (`services/unusual.js`) lists recent amounts the bank's wording does not explain:
income of ₪2,000 or more from a payer seen once in 190 days that is not called a salary; an
everyday purchase of at least ₪1,000 and five times the median from a payee seen once; and a debit
that names an unlinked loan's lender at about its monthly payment. A payee that took such a payment
before the loan began is another loan's. Answers are stored on the row (`expenses.one_off`,
`income.confirmed`, `loans.match_key`); only "not a repayment" is remembered per device. A
withdrawal from savings leaves income and is listed with what the totals leave out.

## Checking all of this end to end

`tests/simulation` invents accounts whose true totals are known, puts them through the real
sync, controllers and bot against a throwaway MySQL, and compares every total with the facts.
Run it after touching anything in this document. See the top of `tests/simulation/run.js`.
