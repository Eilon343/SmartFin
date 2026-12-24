# 003 — Apply hover styles only on devices that hover

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: MEDIUM
- **Category**: Accessibility
- **Estimated scope**: 1 file (`frontend/src/index.css`), 16 rules wrapped
- **Depends on**: 002 (same file; run 002 first so taps already have feedback)

## Problem

Touch browsers apply `:hover` on tap and can keep it until the next tap elsewhere. None of the
hover rules in `index.css` are limited to devices with a pointer. After a tap on a phone, an
expense row can stay highlighted once its dialog has closed, and a soft-red Delete button can
stay solid red, as though it were still pressed or armed.

```css
/* frontend/src/index.css — current, two examples */
.btn.danger:hover { background: var(--danger-btn); color: #fff; }
.exp-row:hover { background: var(--hover-bg); }
```

## Target

Every `:hover` rule sits inside this query, **in its current position in the file**:

```css
@media (hover: hover) and (pointer: fine) { .exp-row:hover { background: var(--hover-bg); } }
```

## Repo conventions to follow

The file already writes short queries on one line, next to the rule they concern:

```css
.row-icon-btn { width: 36px; height: 36px; }
@media (pointer: coarse) { .row-icon-btn { width: 44px; height: 44px; } }
```

## Steps

1. In `frontend/src/index.css`, wrap each rule below **where it stands**, declarations unchanged.
   Line numbers are from commit 7415f60, and plan 002 shifts them, so find rules by selector:

   | Line | Selector |
   |---|---|
   | 165 | `.google-btn:hover` |
   | 181 | `.nav-item:hover` |
   | 192 | `.sidebar-signout:hover` |
   | 235 | `.btn:hover` |
   | 238 | `.btn.primary:hover` |
   | 241 | `.btn.ghost:hover` |
   | 243 | `.btn.danger:hover` |
   | 245 | `.btn.danger-solid:hover` |
   | 277 | `.tx-row:hover` |
   | 413 | `.cat-card:hover` |
   | 432 | `.sub-main:hover .sub-name` |
   | 545 | `.fab:hover` |
   | 737 | `.link-more:hover` |
   | 761 | `.exp-row:hover` |
   | 790 | `.cat-new-card:hover` |
   | 837 | `.rec-row:hover` |

   **Do not gather them into one block.** A media query adds no specificity, so order decides
   the winner. For example `.btn:hover` and `.btn.primary` have equal specificity; if
   `.btn:hover` moved below `.btn.primary`, a hovered primary button would lose its green.
2. Above the first wrapped rule (`.google-btn:hover`) add:
   `/* Hover styles only where a pointer hovers: a tap would leave them stuck on. */`
3. Check for others: `grep -nE ':hover' src/index.css`. Any `:hover` rule not in the table and
   not already inside the query gets the same wrapper.

## Boundaries

- Edit only `frontend/src/index.css`.
- Do NOT wrap `:active`, `:focus` or `:focus-visible` rules. Touch and keyboard users need them.
- Do NOT change any colour, or reorder rules.
- Do NOT add dependencies.
- If a rule is missing or different, STOP and report instead of improvising.

## Verification

- **Mechanical**, from `frontend/`:
  - `npm run build` succeeds.
  - `grep -E ':hover' src/index.css | grep -vc '@media (hover: hover) and (pointer: fine)'`
    prints `0` (this assumes the one-line form shown in Target).
- **Feel check**:
  - Desktop with a mouse: hover a primary button (stays green, slightly brighter), a ghost
    button, a Delete button in a dialog, an expense row, a category card and a menu item. All
    look as they did before.
  - Phone, or the DevTools device toolbar with a mobile preset: tap an expense row, then close
    its dialog. The row is not highlighted.
  - On the same device, open a delete dialog and tap Delete. It gives press feedback but never
    turns solid red.
- **Done when**: the grep prints `0`, the desktop look is unchanged, and nothing stays highlighted after a tap.
