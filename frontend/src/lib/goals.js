/** True when this deposit is the one that takes a goal from below its target to it. Compared
 *  in agorot: 0.1 + 0.2 style sums would otherwise miss a target reached exactly. */
export function reachesTarget(goal, amount) {
  if (!goal || goal.is_ongoing || !(goal.target_amount > 0)) return false;
  const agorot = (n) => Math.round(Number(n) * 100);
  const target = agorot(goal.target_amount);
  return agorot(goal.saved_amount) < target && agorot(goal.saved_amount) + agorot(amount) >= target;
}

/**
 * A goal's hue, the same on the Dashboard and on Savings whatever order they list it in.
 * From the --cat hues like the categories, which follow the theme and leave out the green,
 * amber and red of budget status. The eighth is skipped: as a thick ring its olive reads green.
 */
export function goalColor(goalId) {
  return `var(--cat-${(Math.abs(Number(goalId)) || 0) % 7 + 1})`;
}
