import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import Ring from './Ring';
import { EASE } from '../../lib/motion';

const FILL_MS = 400; // Ring's own fill transition: the moment comes when the circle closes.

/**
 * A goal's ring. When `celebrate` turns on (this deposit reached the target), the ring gives
 * one small pulse and a short burst of confetti in the goal's colour, once. The confetti code
 * is only downloaded at that moment, and never for someone who asked for less motion.
 * `onCelebrated` lets the page forget the moment, so a ring that remounts does not replay it.
 */
export default function GoalRing({ celebrate = false, onCelebrated, ...ring }) {
  const ref = useRef(null);
  const reduced = useReducedMotion();
  const { color } = ring;
  const doneRef = useRef(onCelebrated);
  useEffect(() => { doneRef.current = onCelebrated; });

  useEffect(() => {
    if (!celebrate || reduced) return undefined;
    let cancelled = false;
    let fire;
    const timer = setTimeout(async () => {
      try {
        const { default: confetti } = await import('canvas-confetti');
        const box = ref.current?.getBoundingClientRect();
        if (cancelled || !box) return;
        // The canvas cannot read a CSS variable, so the hue is resolved first.
        const hue = color.startsWith('var(') ? getComputedStyle(ref.current).getPropertyValue(color.slice(4, -1)).trim() : color;
        fire = confetti.create(undefined, { resize: true });
        await fire({
          particleCount: 44, spread: 80, startVelocity: 20, gravity: 0.8, ticks: 110, scalar: 0.75,
          colors: [hue, '#10b981', '#ffffff'], disableForReducedMotion: true, zIndex: 90,
          origin: { x: (box.left + box.width / 2) / window.innerWidth, y: (box.top + box.height / 2) / window.innerHeight },
        });
        if (!cancelled) doneRef.current?.();
      } catch { /* offline: the ring and the message still say it */ }
    }, FILL_MS);
    return () => { cancelled = true; clearTimeout(timer); fire?.reset(); };
  }, [celebrate, reduced, color]);

  return (
    <m.div ref={ref} initial={false} animate={{ scale: celebrate ? [1, 1.08, 1] : 1 }}
      transition={{ delay: celebrate ? FILL_MS / 1000 : 0, duration: 0.4, ease: EASE }}>
      <Ring {...ring} />
    </m.div>
  );
}
