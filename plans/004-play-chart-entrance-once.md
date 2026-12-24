# 004 — Play the chart entrance once per page per session

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: MEDIUM
- **Category**: Purpose & frequency
- **Estimated scope**: 5 files, about 15 changed lines
- **Depends on**: 001 (both touch `Categories.jsx`; run 001 first)

## Problem

Bars, rings and charts on Dashboard, Categories, Insights and Savings fill from empty each time
the page is opened: 0.7s for bars plus up to 0.48s of stagger, 0.9s for rings, and 1s for
lines. The first time, this shows what the shapes mean. But Home is a tab people return to many
times a day, and on every return the budget bars read empty before they read true.

The entrance flag lives in component state, so leaving a page and coming back resets it:

```js
/* frontend/src/lib/intro.js:11 — current */
export function useIntro(ready) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => setOn(false), 600);
    return () => clearTimeout(timer);
  }, [ready]);
  return on;
}
```

## Target

Each page plays its entrance the first time it is ready after the app loads. Every later visit
draws the shapes at their final size at once. A full reload starts over. The durations and
curves stay as they are, because the entrance is now rare.

## Repo conventions to follow

- `FillIn` (`frontend/src/components/ui/FillIn.jsx`) already draws plain shapes when
  `IntroContext` is false. It needs no change.
- Page names match the ids in `frontend/src/components/Layout.jsx`: `dashboard`, `categories`,
  `insights`, `savings`.
- Comments are full sentences that explain why.

## Steps

1. In `frontend/src/lib/intro.js`, keep the import and `IntroContext`. Replace the doc comment
   and `useIntro` with:

   ```js
   // Pages that have made their entrance since the app was loaded.
   const played = new Set();

   /**
    * For a page to provide through IntroContext. `page` is its id in the menu. The entrance plays
    * once per page until the app is reloaded: people come back to these pages many times a day, and
    * a bar that refills on every visit reads as empty before it reads as true. A moment after the
    * data is `ready` it is over, so saving, deleting or switching the period redraws the shapes in
    * place as well.
    */
   export function useIntro(page, ready) {
     const [on, setOn] = useState(() => !played.has(page));
     useEffect(() => {
       if (!ready) return undefined;
       played.add(page);
       const timer = setTimeout(() => setOn(false), 600);
       return () => clearTimeout(timer);
     }, [page, ready]);
     return on;
   }
   ```

   `played.add` belongs in the effect, after `ready`: a visit that left before its data arrived
   showed no entrance and must not use it up.
2. Update the four calls:
   - `frontend/src/pages/Dashboard.jsx:681`: `useIntro(!loading)` → `useIntro('dashboard', !loading)`
   - `frontend/src/pages/Categories.jsx:125`: `useIntro(!loading)` → `useIntro('categories', !loading)`
   - `frontend/src/pages/Insights.jsx:523`: `useIntro(!loading && !!data)` → `useIntro('insights', !loading && !!data)`
   - `frontend/src/pages/Savings.jsx:215`: `useIntro(!loading)` → `useIntro('savings', !loading)`
3. Run `grep -rn "useIntro(" frontend/src` and confirm there are exactly these four calls plus the definition.

## Boundaries

- Do NOT change `lib/motion.js`, `FillIn`, `Ring`, `ProgressBar`, `Sparkline` or `GoalRing`.
  The goal celebration is separate and must still play.
- Do NOT use localStorage or sessionStorage. Once per app load is the intent.
- Do NOT add dependencies.
- If the code does not match the excerpts, STOP and report instead of improvising. One
  difference is expected: after plan 001, `loading` in `Categories.jsx` is a derived constant.

## Verification

- **Mechanical**, from `frontend/`: `npm run build` succeeds, and
  `npx eslint src/lib/intro.js src/pages/Savings.jsx` reports no problems (both are clean at 7415f60).
- **Feel check**, on an account with budgets and goals:
  - Reload on the Dashboard: bars, rings and the line fill in once.
  - Go to Expenses and back: everything on the Dashboard is at its final size from the first frame.
  - Open Insights for the first time: its charts fill. Leave and return: they do not.
  - Reload, then leave the Dashboard before its data arrives (throttle to "Slow 4G"). On return,
    the entrance plays.
  - On Savings, add money that completes a goal: the ring pulse and confetti still play.
  - With `prefers-reduced-motion` on, nothing fills in, even on the first visit.
- **Done when**: each page's entrance plays at most once between full reloads.
