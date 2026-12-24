/** True when this deposit is the one that takes a goal from below its target to it. Compared
 *  in agorot: 0.1 + 0.2 style sums would otherwise miss a target reached exactly. */
export function reachesTarget(goal, amount) {
  if (!goal || goal.is_ongoing || !(goal.target_amount > 0)) return false;
  const agorot = (n) => Math.round(Number(n) * 100);
  const target = agorot(goal.target_amount);
  return agorot(goal.saved_amount) < target && agorot(goal.saved_amount) + agorot(amount) >= target;
}
