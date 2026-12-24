# 006 — Fold the category picker when the log sheet switches to Income

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: LOW (missed opportunity)
- **Category**: Missed opportunities
- **Estimated scope**: 2 files, about 10 changed lines

## Problem

In the log sheet, choosing Income removes the whole category block at once. The sheet is anchored
to the bottom of a phone, so its top edge drops by the height of that block in one frame, and
the control the user just pressed moves away from the thumb. On desktop the dialog is centred,
so both edges jump.

```jsx
/* frontend/src/components/LogTransaction.jsx:197 — current */
{tab === 'expense' && (
  <fieldset className="log-cats">
    ...
  </fieldset>
)}
```

## Target

The block opens over 200ms and closes over 160ms, both on `[0.2, 0.8, 0.2, 1]`. These are the
values already built into `Collapse`. Opening the sheet never plays this fold.

## Repo conventions to follow

Use `frontend/src/components/ui/Collapse.jsx` as it is. It clips its content, so content with
focus rings needs room at the sides. Exemplar, `index.css`:

```css
/* The box clips while it opens; the padding leaves room for a card's focus ring. */
.cat-idle { margin-inline: -4px; }
.cat-idle > .grid { padding: 12px 4px 4px; }
```

## Steps

1. In `LogTransaction.jsx`, add `import Collapse from './ui/Collapse';` beside the other `./ui/` imports.
2. Replace `{tab === 'expense' && (` with `<Collapse open={tab === 'expense'} className="log-cats-fold">`
   and its closing `)}` with `</Collapse>`. Leave the `<fieldset>` and everything in it unchanged.
3. The effect at line 64 resets the form when the sheet opens, including `setTab('expense')`. If the
   sheet was last closed on Income, that reset would now play the fold as the sheet slides in.
   Reset the tab on closing instead: remove `setTab('expense');` from the `if (open)` block and
   add after that block:

   ```jsx
   // Reset on the way out, not in: changed while the sheet opens, the categories would fold
   // open as it slides up. The closing sheet keeps showing what it showed.
   else setTab('expense');
   ```

   `tab` must also start as `'expense'` in its `useState`. If it does not, STOP and report.
4. In `index.css`, after the `.log-cats` rule (line 579) add:

   ```css
   /* The box clips while it folds; the padding leaves room for a chip's focus ring. */
   .log-cats-fold { margin-inline: -4px; }
   .log-cats-fold > .log-cats { padding-inline: 4px; }
   ```

## Boundaries

- Do NOT change `Collapse`, `BottomSheet` or `DialogSurface`.
- Do NOT animate the "more categories" chip or the currency sign.
- Do NOT add dependencies.
- If the code does not match, STOP and report.

## Verification

- **Mechanical**, from `frontend/`: `npm run build` succeeds, and
  `npx eslint src/components/LogTransaction.jsx` reports no new problems.
- **Feel check**, at 375px wide and on desktop:
  - Switch Expense → Income → Expense: the sheet's edge glides, and the Save button stays at the bottom.
  - Switch back and forth quickly: it reverses from where it is and never restarts.
  - Switch to Income, close the sheet, and reopen it: it opens on Expense with categories in
    place, and nothing folds during the slide-up.
  - While the sheet closes on Income, its content does not flip back to Expense.
  - Pick a category, switch to Income and back: the category is still picked.
  - Tab through the chips: no focus ring is cut off at the sides, in English or Hebrew.
  - On Income, Tab skips the categories.
  - With `prefers-reduced-motion` on, the switch is instant.
- **Done when**: switching tabs never makes the sheet jump, and opening it never plays the fold.
