# 001 — Keep the page on screen while it refreshes

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: HIGH
- **Category**: Interruptibility
- **Estimated scope**: 3 files, about 30 changed lines

## Problem

On Subscriptions, Income and Categories, every save, delete, pause or approve calls a loader
that starts with `setLoading(true)`. The page then returns its skeleton **instead of** its
content. The whole page blinks to grey boxes and back, for a one-row change. Dialogs, drawers
and toasts are children of that content, so they are unmounted mid-exit and their closing
animation is cut off.

```jsx
/* frontend/src/pages/Subscriptions.jsx:50 — current */
const reload = useCallback(() => {
  setLoading(true);
  api.get('/subscriptions')
    .then(r => { setSubs(r.data); setFailed(f => ({ ...f, subs: false })); })
    .catch(() => setFailed(f => ({ ...f, subs: true })))
    .finally(() => setLoading(false));
```

```jsx
/* frontend/src/pages/Income.jsx:87 — current */
const reload = useCallback(() => {
  setLoading(true);
  Promise.all([
    api.get(`/income?month=${month}`),
    api.get(`/income/summary?month=${month}`),
  ])
    .then(([r1, r2]) => {
      setEntries(r1.data);
      setSummary(r2.data);
      setLoadFailed(false);
    })
    // Clear the last period's rows: they would sit under this period's name.
    .catch(() => { setEntries([]); setSummary(null); setLoadFailed(true); })
    .finally(() => setLoading(false));
}, [month]);
```

```jsx
/* frontend/src/pages/Categories.jsx:124 and :132 — current */
const [loading, setLoading] = useState(true);
const intro = useIntro(!loading);
// ...
const load = useCallback(() => {
  setLoading(true);
  Promise.allSettled([
    api.get(`/budgets?month=${month}`),
    api.get(`/expenses?month=${month}`),
  ]).then(([b, e]) => {
    setFailed({ budgets: b.status === 'rejected', expenses: e.status === 'rejected' });
    if (b.status === 'fulfilled') setBudgets((b.value.data.budgets || []).slice().sort((a, z) => a.category.localeCompare(z.category)));
    if (e.status === 'fulfilled') setExpenses(Array.isArray(e.value.data) ? e.value.data : []);
  }).finally(() => setLoading(false));
}, [month]);
```

All three pages then have `if (loading) return (<skeleton>)` (Subscriptions:187, Income:176,
Categories:189).

## Target

- The skeleton appears only when there is nothing correct to show yet.
- A refresh of the same data leaves the content fully visible and swaps it in place.
- Money from one period is never presented as another's. On Income, while a different period
  loads, the old list stays at `opacity: 0.5` with `transition: opacity .15s`, and the totals are
  hidden. On Categories (its period only changes when settings arrive) the skeleton shows
  until the right period has loaded.
- An older, slower response never overwrites a newer one.

## Repo conventions to follow

`frontend/src/pages/Expenses.jsx` already does this. Imitate it:

```jsx
const requestSeq = useRef(0);
const [loadedMonth, setLoadedMonth] = useState(null);
// in reload:  const seq = ++requestSeq.current;  ... if (seq === requestSeq.current) { ... setLoadedMonth(month); }
const stale = loadedMonth !== null && loadedMonth !== month && !loadError;
// on the list card:
<div className="card exp-card" aria-busy={stale || undefined} style={{ opacity: stale ? 0.5 : 1, transition: 'opacity .15s' }}>
```

`Savings.jsx` and `Loans.jsx` also refresh without `setLoading(true)`.
Comments in this repo are full sentences that explain why. Match that.

## Steps

### Subscriptions.jsx

1. In `reload` (line 50), delete the line `setLoading(true);`. `loading` already starts as
   `true` and `.finally` clears it, so the skeleton now shows on the first load only. Change
   nothing else in this file.

### Income.jsx

2. Line 1: add `useRef` to the import from `'react'`.
3. Directly above `const reload`, add:

   ```jsx
   // Only the newest request may fill the list, and it says which period it filled.
   const requestSeq = useRef(0);
   const [loadedMonth, setLoadedMonth] = useState(null);
   ```

4. Replace the whole `reload` with:

   ```jsx
   const reload = useCallback(() => {
     const seq = ++requestSeq.current;
     const newest = () => seq === requestSeq.current;
     Promise.all([
       api.get(`/income?month=${month}`),
       api.get(`/income/summary?month=${month}`),
     ])
       .then(([r1, r2]) => {
         if (!newest()) return;
         setEntries(r1.data);
         setSummary(r2.data);
         setLoadFailed(false);
       })
       // Clear the last period's rows: they would sit under this period's name.
       .catch(() => { if (newest()) { setEntries([]); setSummary(null); setLoadFailed(true); } })
       .finally(() => { if (newest()) { setLoadedMonth(month); setLoading(false); } });
   }, [month]);
   // While another period loads, the old list stays (no jump) but is dimmed and its totals
   // hidden, so it is never read as the new period's.
   const stale = loadedMonth !== null && loadedMonth !== month && !loadFailed;
   ```

5. Line 211: change `{!loadFailed && <p className="exp-summary">` to
   `{!loadFailed && !stale && <p className="exp-summary">`.
6. Line 219, under the `{/* Entries */}` comment: change
   `<div className="card" style={{ overflow: 'hidden' }}>` to
   `<div className="card" aria-busy={stale || undefined} style={{ overflow: 'hidden', opacity: stale ? 0.5 : 1, transition: 'opacity .15s' }}>`.
   An identical `<div>` exists in the skeleton at line 184. Do not change that one.

### Categories.jsx

7. Replace `const [loading, setLoading] = useState(true);` (line 124) with:

   ```jsx
   // The period on screen. A refresh of the same one keeps the cards where they are; the
   // skeleton is only for a period that has not arrived yet.
   const [loadedMonth, setLoadedMonth] = useState(null);
   const loading = loadedMonth !== month;
   const requestSeq = useRef(0);
   ```

   Leave the next line, `const intro = useIntro(!loading);`, as it is. `useRef` is already imported.
8. Replace the whole `load` with:

   ```jsx
   const load = useCallback(() => {
     const seq = ++requestSeq.current;
     Promise.allSettled([
       api.get(`/budgets?month=${month}`),
       api.get(`/expenses?month=${month}`),
     ]).then(([b, e]) => {
       if (seq !== requestSeq.current) return;
       setFailed({ budgets: b.status === 'rejected', expenses: e.status === 'rejected' });
       if (b.status === 'fulfilled') setBudgets((b.value.data.budgets || []).slice().sort((a, z) => a.category.localeCompare(z.category)));
       if (e.status === 'fulfilled') setExpenses(Array.isArray(e.value.data) ? e.value.data : []);
       setLoadedMonth(month);
     });
   }, [month]);
   ```

9. Confirm that `setLoading` no longer appears in Categories.jsx.

## Boundaries

- Do NOT touch Expenses, Dashboard, Insights, Savings, Loans or any shared component.
- Do NOT add row animations. That is separate work.
- Do NOT change the skeleton markup or any copy.
- Do NOT add dependencies.
- If the code does not match the excerpts above, STOP and report instead of improvising.

## Verification

- **Mechanical**, from `frontend/`:
  - `npm run build` succeeds.
  - `npx eslint src/pages/Subscriptions.jsx src/pages/Income.jsx src/pages/Categories.jsx`
    reports no error that was not there before. At commit 7415f60 these files had 1, 1 and 2
    errors, including `react-hooks/set-state-in-effect`; expect the same number or fewer.
- **Feel check**: run against the real backend with test data, DevTools network throttled to "Slow 4G":
  - Subscriptions: pause a subscription. The page stays, and the row moves to the paused group. No grey boxes.
  - Subscriptions: delete one. The dialog plays its full closing animation (Animations panel at 10%).
  - Income: edit an entry. The list stays at full opacity and updates in place.
  - Income: change the period. The list dims to 50%, the totals disappear, then the new list appears.
  - Income: change the period twice quickly. The list ends on the last one chosen.
  - Categories: save a budget from the drawer. The drawer slides out fully, the bar moves to its
    new width, and the confirmation toast enters once.
  - Reload each page. The skeleton still appears on first load.
  - Turn on `prefers-reduced-motion` in the Rendering panel. Everything still works, without movement.
- **Done when**: no save, delete, pause or approve on these pages shows a skeleton, and all checks pass.
