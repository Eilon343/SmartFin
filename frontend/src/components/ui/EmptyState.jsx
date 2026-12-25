import Icon from './Icon';

/**
 * Empty, error and first-run states in one shape: what is (or isn't) here, why, and the
 * next step. `tone="error"` makes it a live alert so a failed load is announced, not just drawn.
 */
export default function EmptyState({ icon, title, body, action, tone, compact = false }) {
  return (
    <div className={`empty${compact ? ' compact' : ''}`} role={tone === 'error' ? 'alert' : undefined}>
      {icon && <span className="empty-icon"><Icon name={icon} size={compact ? 20 : 28} /></span>}
      {title && <p className="empty-title">{title}</p>}
      {body && <p className="empty-body">{body}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
