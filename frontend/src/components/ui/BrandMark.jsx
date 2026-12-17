/**
 * The SmartFin app icon: an emerald F on an ink tile, the same drawing as public/icon.svg
 * and docs/brand/smartfin-icon.svg. Decorative here: the product name always sits beside
 * it, so screen readers skip it.
 */
const F_PATH = 'M426 1570 L758 1570 L845 1213 L1272 1213 L1365 915 L918 915 L950 785 C966 720 1005 684 1078 684 L1390 684 C1425 684 1453 660 1462 628 L1503 455 C1515 405 1482 362 1435 362 L1075 362 C860 362 687 500 638 700 Z';

export default function BrandMark({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false"
      style={{ display: 'block', flexShrink: 0 }}>
      <rect width="512" height="512" rx="114" fill="#07090D" />
      <path fill="#10B981" transform="translate(256 256) scale(0.2483) translate(-967 -966)" d={F_PATH} />
    </svg>
  );
}
