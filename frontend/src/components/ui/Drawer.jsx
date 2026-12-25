import DialogSurface from './DialogSurface';
import { useI18n } from '../../context/I18nContext';
import { SLIDE_IN, SLIDE_OUT, NONE } from '../../lib/motion';

// Slides from the edge it is docked to: the right in English, the left in Hebrew.
const from = (x) => ({
  hidden: { x },
  shown: { x: 0, transition: SLIDE_IN },
  gone: (instant) => ({ x, transition: instant ? NONE : SLIDE_OUT }),
});
const ltr = from('100%');
const rtl = from('-100%');

export default function Drawer(props) {
  const { lang } = useI18n();
  return <DialogSurface {...props} className="drawer" motion={lang === 'he' ? rtl : ltr} instantOnNavigate />;
}
