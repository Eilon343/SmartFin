/**
 * Category identity and budget status, shared by every screen.
 *
 * Colour follows the category, not its position in a list: Food is the same hue on the
 * Dashboard, Categories and Insights, whatever order each screen sorts by. The hues come
 * from --cat-1…8 in index.css, which avoid green, amber and red: those three mean budget
 * status and nothing else.
 */

const ICONS = [
  ['groceries', 'utensils-crossed'], ['food', 'utensils-crossed'], ['restaurant', 'wine'],
  ['transport', 'car'], ['transit', 'car'], ['fuel', 'fuel'],
  ['housing', 'house'], ['home', 'house'], ['rent', 'house'],
  ['utilities', 'zap'], ['entertainment', 'tv'], ['leisure', 'wine'],
  ['health', 'heart-pulse'], ['medical', 'heart-pulse'], ['personalcare', 'scissors'],
  ['shopping', 'shopping-bag'], ['clothing', 'shirt'],
  ['kids', 'baby'], ['education', 'graduation-cap'], ['travel', 'plane'],
  ['gym', 'dumbbell'], ['sports', 'dumbbell'], ['pets', 'paw-print'],
  ['subscriptions', 'repeat'], ['insurance', 'shield'], ['bankfees', 'landmark'],
  ['loans', 'hand-coins'], ['savings', 'piggy-bank'], ['transfers', 'arrow-left-right'],
  ['cash', 'banknote'], ['misc', 'package'], ['other', 'package'],
];

export function catIcon(name) {
  const key = String(name ?? '').toLowerCase().replace(/[^a-z]/g, '');
  for (const [k, v] of ICONS) if (key.includes(k)) return v;
  return 'tag';
}

const PALETTE_SIZE = 8;

/** A stable hue for a category name (or id), as a CSS variable. */
export function catColor(name) {
  const s = String(name ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `var(--cat-${(h % PALETTE_SIZE) + 1})`;
}

/**
 * Budget status from percent used. Green until 80%, amber from 80% up to the limit,
 * red only once the limit is actually passed. Red before the money runs out cried wolf.
 */
export function budgetTone(p) {
  if (p > 100) return 'over';
  if (p >= 80) return 'warn';
  return 'ok';
}

export const TONE_COLOR = { ok: 'var(--emerald)', warn: 'var(--amber)', over: 'var(--rose)' };
