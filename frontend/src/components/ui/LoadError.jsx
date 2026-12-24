import EmptyState from './EmptyState';
import Icon from './Icon';
import { useI18n } from '../../context/I18nContext';

/**
 * A request that failed, said out loud. Never fall back to an empty state for one: "No goals
 * yet" shown to someone with five goals and a dropped connection reads as lost data.
 *
 * Without `stale` it fills the place of the content. With `stale`, earlier data is still on
 * screen and this is the line above it saying so.
 */
export default function LoadError({ title, body, onRetry, stale = false, compact = false }) {
  const { t } = useI18n();
  const retry = (
    <button type="button" className={`btn${stale || compact ? '' : ' primary'}`} onClick={onRetry}>
      <Icon name="refresh-cw" size={14} /> {t('common_retry')}
    </button>
  );

  if (stale) {
    return (
      <div className="card card-pad load-stale" role="alert">
        <Icon name="wifi-off" size={16} color="var(--amber)" />
        <span className="load-stale-text">{title}</span>
        {retry}
      </div>
    );
  }
  return (
    <EmptyState tone="error" compact={compact} icon="wifi-off" title={title}
      body={body ?? t('load_err_body')} action={retry} />
  );
}
