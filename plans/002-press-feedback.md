# 002 — Make every pressable surface respond to a press

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: MEDIUM
- **Category**: Physicality
- **Estimated scope**: 1 file (`frontend/src/index.css`), about 25 changed lines

## Problem

The app is used mostly by touch. `index.css:138` removes the browser's own tap flash
(`-webkit-tap-highlight-color: transparent`), but most tappable surfaces have no `:active`
style to replace it: expense rows, category cards, tab bar items, menu items, segmented
buttons. A tap shows nothing until its result arrives. The standard button only drops 1px
in 50ms, which a thumb covers.

```css
/* frontend/src/index.css:233 and :236 — current */
  transition: background-color .15s, border-color .15s, transform .05s;
}
.btn:hover { background: var(--hover-bg); color: var(--text-0); }
.btn:active { transform: translateY(1px); }
```

## Target

| Surface | On press | Release |
|---|---|---|
| `.btn` | `transform: scale(.97)` | 160ms |
| `.goal-type-btn` | `transform: scale(.97)` | 160ms |
| `.cat-card`, `.cat-new-card` | `transform: scale(.98)` (large, so a smaller change) | 160ms |
| `.exp-row`, `.rec-row`, `.nav-item` | `background: var(--hover-bg-2)`, at once | fades over 150ms |
| `.mobile-nav-item`, `.seg button`, `.sub-main`, `.link-more` | `opacity: .6`, at once | fades over 150ms |

Full-width rows change colour instead of scaling: scaling would pull their edges away from
the card. The curve for every transform is `cubic-bezier(.2,.8,.2,1)`.

## Repo conventions to follow

The app has one curve, `[0.2, 0.8, 0.2, 1]` in `frontend/src/lib/motion.js`, written in CSS as
`cubic-bezier(.2,.8,.2,1)`. Use exactly that. Exemplar, `index.css:587`:

```css
  transition: background-color .15s, border-color .15s, color .15s, transform .12s cubic-bezier(.2,.8,.2,1);
}
.log-chip:active { transform: scale(.97); }
```

A global `prefers-reduced-motion` rule near line 670 already cuts every transition to 0.01ms,
so press states need no reduced-motion rule of their own.

## Steps

All in `frontend/src/index.css`. Put each `:active` rule **after** the same element's `:hover`
rule: they have equal specificity, so the later one wins.

1. `.btn` (line 233): change the transition to
   `transition: background-color .15s, border-color .15s, transform .16s cubic-bezier(.2,.8,.2,1);`
2. Replace `.btn:active { transform: translateY(1px); }` with
   `.btn:active:not(:disabled) { transform: scale(.97); }`
3. `.nav-item`: after the `.nav-item:hover` rule (line 181) add
   `.nav-item:active { background: var(--hover-bg-2); transition-duration: 0s; }`
4. `.seg button` (line 405): add `transition: opacity .15s;` to the rule. After the
   `.seg button.on` rule add `.seg button:active { opacity: .6; transition-duration: 0s; }`
5. `.cat-card` (line 412): change `transition: border-color .15s;` to
   `transition: border-color .15s, transform .16s cubic-bezier(.2,.8,.2,1);`. After
   `.cat-card:hover` add `.cat-card:active { transform: scale(.98); }`
6. `.sub-main` (line 429): add `transition: opacity .15s;` at the end of the rule. After
   `.sub-main:hover .sub-name` add `.sub-main:active { opacity: .6; transition-duration: 0s; }`
7. `.mobile-nav-item` (line 508, inside `@media (max-width: 880px)`): change
   `transition: color .15s;` to `transition: color .15s, opacity .15s;`. After
   `.mobile-nav-item.active` add
   `.mobile-nav-item:not(.mobile-nav-log):active { opacity: .6; transition-duration: 0s; }`.
   The Log button is excluded because it already scales.
8. `.link-more` (line 736): add `transition: opacity .15s;`. After `.link-more:hover` add
   `.link-more:active { opacity: .6; transition-duration: 0s; }`
9. `.exp-row` (line 757): add `transition: background-color .15s;`. After `.exp-row:hover` add
   `.exp-row:active { background: var(--hover-bg-2); transition-duration: 0s; }`
10. `.cat-new-card` (line 787): add `transition: transform .16s cubic-bezier(.2,.8,.2,1);`.
    After `.cat-new-card:hover` add `.cat-new-card:active { transform: scale(.98); }`
11. `.rec-row` (line 835): add `transition: background-color .15s;`. After `.rec-row:hover` add
    `.rec-row:active { background: var(--hover-bg-2); transition-duration: 0s; }`
12. `.goal-type-btn` (line 855): add `transition: transform .16s cubic-bezier(.2,.8,.2,1);`.
    After the rule add `.goal-type-btn:active { transform: scale(.97); }`
13. Above the edited `.btn:active` rule add this comment:
    `/* The tap flash is off (see html above), so everything pressable answers a press itself. */`

## Boundaries

- Edit only `frontend/src/index.css`. No JSX changes.
- Do NOT change `.log-chip:active` or `.mobile-nav-log:active .mobile-nav-log-btn`.
- Do NOT add `:active` to `.tx-row`: those rows are not clickable.
- Do NOT change hover rules. Plan 003 does that.
- Do NOT add dependencies or new easing curves.
- If a rule does not match the text quoted here, STOP and report instead of improvising.

## Verification

- **Mechanical**: from `frontend/`, `npm run build` succeeds.
  `grep -c "translateY(1px)" src/index.css` prints `0`.
- **Feel check**, on a real phone where possible (otherwise the DevTools device toolbar):
  - Press and hold an expense row: it darkens at once, and fades back when released.
  - Press and hold a dashboard category card: it shrinks slightly from its centre, and the text stays sharp.
  - Tap each tab: it dims at once. Tap Log: only its green button shrinks, as before.
  - Tap quickly and repeatedly on a button: it never jumps or restarts.
  - Scroll the expenses list with a thumb. Rows may darken briefly on touch; if this is
    distracting on a real phone, report it.
  - A disabled button (while saving) does not move.
  - With the Animations panel at 10%, the button eases back to full size with no overshoot.
  - With `prefers-reduced-motion` on, press states still appear, without easing.
  - Repeat one pass in Hebrew and in the light theme. The pressed background is visible in both.
- **Done when**: every surface in the Target table visibly responds to a press.
