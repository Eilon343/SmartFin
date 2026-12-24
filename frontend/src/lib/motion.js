// The one curve and the few durations every animation in the app uses. Exits are shorter
// than entrances: the user has already decided, so the interface should get out of the way.
export const EASE = [0.2, 0.8, 0.2, 1];
export const ENTER = { duration: 0.22, ease: EASE };
export const EXIT = { duration: 0.16, ease: EASE };
export const SLIDE_IN = { duration: 0.28, ease: EASE };
export const SLIDE_OUT = { duration: 0.2, ease: EASE };
export const NONE = { duration: 0 };

// Shapes that fill in when a page is entered (see components/ui/FillIn). `custom` is the
// shape's place in its list; the wait stops growing after the eighth so a long list is not slow.
const fill = (order = 0, duration = 0.7) => ({ duration, ease: EASE, delay: Math.min(order, 8) * 0.06 });
export const barFill = {
  empty: { scaleX: 0 },
  full: (order) => ({ scaleX: 1, transition: fill(order) }),
};
/** `custom` here is the length of the arc. */
export const ringFill = {
  empty: (arc) => ({ strokeDashoffset: arc }),
  full: { strokeDashoffset: 0, transition: fill(0, 0.9) },
};
export const lineDraw = {
  empty: { scaleX: 0 },
  full: { scaleX: 1, transition: { duration: 1, ease: [0.4, 0, 0.2, 1] } },
};
/** The dot at the end of a line lands as the line reaches it. */
export const dotLand = {
  empty: { scale: 0 },
  full: { scale: 1, transition: { duration: 0.25, ease: EASE, delay: 0.85 } },
};
