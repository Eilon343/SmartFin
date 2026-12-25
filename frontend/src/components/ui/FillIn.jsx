import { useContext, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { IntroContext } from '../../lib/intro';

/**
 * The still frame around a shape that fills in: a bar's track, a ring's or a chart's svg.
 * Shapes inside it carry the variants from lib/motion (empty -> full) and start once the frame
 * is on screen, so a chart further down fills when the user scrolls to it. Outside a page's
 * entrance it is a plain element and the shapes are simply drawn. Numbers never wait for it.
 */
export default function FillIn({ as = 'div', ...props }) {
  const intro = useContext(IntroContext);
  const reduced = useReducedMotion();
  const [plays] = useState(intro && !reduced);
  const Frame = m[as];
  return plays
    ? <Frame {...props} initial="empty" whileInView="full" viewport={{ once: true, amount: 0.4 }} />
    : <Frame {...props} />;
}
