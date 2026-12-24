# 005 — Fold rows in and out on Subscriptions, Income and Loans

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: LOW (missed opportunity)
- **Category**: Missed opportunities / cohesion
- **Estimated scope**: 1 new file, 5 edited files, about 60 changed lines
- **Depends on**: 001 (required: until then the skeleton replaces the list and nothing can fold)

## Problem

On Expenses, a row that is added or deleted folds open or closed over 200ms, and the rows below
move with it. On Subscriptions, Income and Loans the same change is a jump. Pausing a
subscription is the worst case: the row vanishes from one group and appears in another, with
nothing showing that it moved.

```jsx
/* frontend/src/pages/Subscriptions.jsx:310 — current */
<div className="sub-list">{withNext.map(subRow)}</div>
{paused.length > 0 && (
  <>
    <h3 className="sub-group-label">{t('sub_paused_group').replace('{n}', paused.length)}</h3>
    <div className="sub-list">{paused.map(subRow)}</div>
  </>
)}
```

Income (`pages/Income.jsx:230`, `entries.map`) and Loans (`pages/Loans.jsx:217`, `loans.map`)
render plain rows the same way.

## Target

Added and removed rows animate `height` and `opacity` for 200ms on `[0.2, 0.8, 0.2, 1]`: the
existing `SLIDE_OUT` token. Nothing animates on first load or on a change of period.

## Repo conventions to follow

`frontend/src/pages/Expenses.jsx:51` has the exact component. Move it and reuse it:

```jsx
// A row, or a whole day, that arrives or leaves takes its height with it, so the list closes
// up and opens instead of jumping. On the way out it is already gone for keyboard and clicks.
function Folding({ as, className, label, children }) {
  const present = useIsPresent();
  const Tag = m[as];
  return (
    <Tag className={`collapse ${className || ''}`} aria-label={label} inert={!present}
      initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
      transition={SLIDE_OUT}>
      {children}
    </Tag>
  );
}
```

`components/ui/Collapse.jsx` is for a whole section that opens and closes. Padding and borders
go on an element **inside** the folding box, never on the box, or its height cannot reach 0.

## Steps

### Shared component

1. Create `frontend/src/components/ui/Folding.jsx`. Import `useIsPresent` from `'motion/react'`,
   `* as m` from `'motion/react-m'` and `SLIDE_OUT` from `'../../lib/motion'`. Move the function
   and its comment there unchanged, as the default export.
2. In `Expenses.jsx`, delete the local `Folding` and its comment, import the new one from
   `'../components/ui/Folding'`, and remove what is now unused: `useIsPresent`, the `m` import
   and the `SLIDE_OUT` import. Keep `AnimatePresence`.

### CSS (`frontend/src/index.css`)

3. Directly after `.collapse { overflow: hidden; }` (line 615) add:

   ```css
   /* A folding row clips its content, so it is 4px wider each side to leave room for a focus
      ring. Each row is the last child of its own box, so the divider is decided by the box. */
   .fold-row { margin-inline: -4px; padding-inline: 4px; }
   .fold-row > .sub-row { border-bottom: 1px solid var(--row-divider); }
   .fold-row:last-child > .sub-row { border-bottom: none; }
   .fold-row > button.sub-row:focus-visible { outline: 2px solid var(--emerald); outline-offset: -2px; }
   ```

   These must stay below `.sub-row:last-child` (line 425), which has equal specificity to the second rule.
4. Replace the two `li` rules of the upcoming list with:

   ```css
   .sub-upcoming-row { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; gap: 12px; align-items: baseline;
     padding: 8px 0; border-bottom: 1px solid var(--row-divider); font-size: var(--fs-sm); }
   .sub-upcoming li:last-child .sub-upcoming-row { border-bottom: none; }
   ```

### Subscriptions.jsx

5. Import `AnimatePresence` from `'motion/react'`, plus `Folding` and `Collapse` from
   `'../components/ui/…'`.
6. In `subRow`, wrap the row: the outer element becomes
   `<Folding as="div" key={s.subscription_id} className="fold-row">`, and the existing
   `<div className={`sub-row…`}>` goes inside it without its `key`.
7. Replace the block quoted in Problem with:

   ```jsx
   <div className="sub-list"><AnimatePresence initial={false}>{withNext.map(subRow)}</AnimatePresence></div>
   <Collapse open={paused.length > 0}>
     <h3 className="sub-group-label">{t('sub_paused_group').replace('{n}', paused.length)}</h3>
     <div className="sub-list"><AnimatePresence initial={false}>{paused.map(subRow)}</AnimatePresence></div>
   </Collapse>
   ```

8. In the `<ol className="sub-upcoming">` list (line 293), wrap the `.map` in
   `<AnimatePresence initial={false}>`. Each `<li key={s.subscription_id}>` becomes
   `<Folding as="li" key={s.subscription_id}><div className="sub-upcoming-row">`, holding the same
   three spans, closed with `</div></Folding>`.

### Income.jsx

9. Import `AnimatePresence` and `Folding` as above.
10. On the list wrapper `<div style={{ padding: '0 22px 14px' }}>` (line 229) add
    `key={loadedMonth}`, so another period is a new list and simply appears. (`loadedMonth`
    comes from plan 001.) Inside it, wrap `entries.map(...)` in `<AnimatePresence initial={false}>`,
    and wrap each `<div className="inc-row">` in
    `<Folding as="div" key={entry.income_id} className="fold-row">`, moving the `key` to it.

### Loans.jsx

11. Import `AnimatePresence` and `Folding`. Wrap `loans.map(...)` (line 217) in
    `<AnimatePresence initial={false}>`, and each `<button className="sub-row">` in
    `<Folding as="div" key={l.loan_id} className="fold-row">`, moving the `key` to it.

## Boundaries

- Do NOT change the 200ms timing or the curve.
- Do NOT animate the installment plans, detected repayments, empty states or totals.
- Do NOT use Motion's `layout` prop: `MotionProvider` deliberately leaves the layout engine out.
- Do NOT add dependencies.
- If plan 001 is not done, or the code does not match, STOP and report.

## Verification

- **Mechanical**, from `frontend/`: `npm run build` succeeds, and `npx eslint src` reports no
  new problems compared with a run made before you started.
- **Feel check**:
  - Pause a subscription: it folds out of the active and upcoming lists while the paused group
    opens or gains a row. Resume the only paused one: the whole group folds away.
  - Delete an income entry and a loan: the rows below slide up, with no jump at the end.
  - Add one of each: the new row folds open.
  - Change the period on Income: rows do not fold; the new list simply appears.
  - Load each page: nothing folds on arrival.
  - Dividers are as before: between rows, and none under the last subscription.
  - Tab through every row and button: no focus ring is cut off.
  - Pause, then resume quickly: the row turns back from where it is.
  - At 10% in the Animations panel, height reaches 0 smoothly.
  - Expenses still folds rows exactly as before.
  - With `prefers-reduced-motion` on, rows change instantly.
- **Done when**: all four lists behave the same when a row comes or goes.
