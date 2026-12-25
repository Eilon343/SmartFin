import { LazyMotion, MotionConfig, domAnimation, useReducedMotion } from 'motion/react';
import { ENTER } from '../../lib/motion';

/**
 * Loads only the part of Motion the app uses (no drag, no layout engine) and gives every
 * animation the same curve. index.css stops CSS motion for people who asked for less of it;
 * this does the same for Motion, heights and fades included.
 */
export default function MotionProvider({ children }) {
  const reduced = useReducedMotion();
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig transition={ENTER} reducedMotion="user" skipAnimations={!!reduced}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
}
