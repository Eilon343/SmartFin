import DialogSurface from './DialogSurface';
import { ENTER, EXIT, NONE } from '../../lib/motion';

const motion = {
  hidden: { opacity: 0, scale: 0.96, y: 10 },
  shown: { opacity: 1, scale: 1, y: 0, transition: ENTER },
  gone: (instant) => ({ opacity: 0, scale: 0.97, transition: instant ? NONE : EXIT }),
};

export default function Modal(props) {
  return <DialogSurface {...props} className="modal" motion={motion} />;
}
