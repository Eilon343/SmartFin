# 007 — Let a quick flick turn the tour page

- **Status**: DONE
- **Commit**: 7415f60
- **Severity**: LOW (missed opportunity)
- **Category**: Interruptibility (gestures)
- **Estimated scope**: 1 file, about 12 changed lines

## Problem

The welcome and what's-new tours turn the page on a swipe only if the finger travelled 45px. A
quick, short flick is the natural way to turn a card, and it is ignored.

```jsx
/* frontend/src/components/ui/TourDeck.jsx:49 — current */
const onTouchStart = (e) => {
  const p = e.touches[0];
  touch.current = { x: p.clientX, y: p.clientY };
};
// ... in onTouchEnd:
touch.current = null;

if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return;
```

## Target

A swipe counts if it travelled at least 45px, **or** if it moved at least 10px at more than
0.11px per millisecond. The horizontal-to-vertical ratio check stays.

## Repo conventions to follow

Gesture thresholds are named constants above the component, with a comment saying why (lines 17–21).

## Steps

1. After `const SWIPE_RATIO = 1.2;` add:

   ```jsx
   // A quick flick counts even when it is short: speed in px per ms. The small floor keeps a
   // tap with a slight slip from turning the page.
   const FLICK_MIN_SPEED = 0.11;
   const FLICK_MIN_DISTANCE = 10;
   ```

2. In `onTouchStart`, store the time: `touch.current = { x: p.clientX, y: p.clientY, at: e.timeStamp };`
3. In `onTouchEnd`, before `touch.current = null;` add
   `const elapsed = Math.max(1, e.timeStamp - touch.current.at);`
4. Replace `if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return;` with:

   ```jsx
   const flick = Math.abs(dx) >= FLICK_MIN_DISTANCE && Math.abs(dx) / elapsed > FLICK_MIN_SPEED;
   if (Math.abs(dx) < SWIPE_MIN_DISTANCE && !flick) return;
   ```

## Boundaries

- Edit only `TourDeck.jsx`. Do NOT add finger-following drag, and do NOT change the page animation.
- Do NOT change the ratio check or the Hebrew direction logic.
- Do NOT add dependencies.
- If the code does not match, STOP and report.

## Verification

- **Mechanical**, from `frontend/`: `npm run build` succeeds, and
  `npx eslint src/components/ui/TourDeck.jsx` reports no new problems.
- **Feel check**, on a real phone (mouse emulation does not reproduce a flick well). Open the
  tour from the news banner or with a new account:
  - A short, quick flick turns the page. A long, slow swipe still does.
  - Tapping Next moves exactly one page.
  - Scrolling the text up or down never turns the page.
  - In Hebrew, the directions are mirrored.
  - Flicking past the first or last page does nothing.
  - With `prefers-reduced-motion` on, flicks still turn the page, without the slide.
- **Done when**: every check passes on a phone. If taps turn pages by accident, report it.
