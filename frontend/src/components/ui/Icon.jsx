import * as LucideIcons from 'lucide-react';

// Icons that point along the reading direction. In Hebrew "next" is to the left, so these
// mirror under dir="rtl" (see .flip-rtl in index.css). Pass noFlip where a caller already
// picks the direction itself, as TourDeck does.
const DIRECTIONAL = new Set(['chevron-right', 'chevron-left', 'arrow-right', 'arrow-left', 'chevrons-right', 'chevrons-left']);

export default function Icon({ name, size = 16, strokeWidth = 1.75, color, style, className, noFlip }) {
  if (!name) return null;
  const pascal = name.split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  const IconComponent = LucideIcons[pascal];
  if (!IconComponent) return null;
  const cls = [className, !noFlip && DIRECTIONAL.has(name) ? 'flip-rtl' : null].filter(Boolean).join(' ') || undefined;
  return <IconComponent size={size} strokeWidth={strokeWidth} color={color} style={style} className={cls} aria-hidden="true" />;
}
