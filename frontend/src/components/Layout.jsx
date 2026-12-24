import { Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { Outlet, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import Icon from './ui/Icon';
import Sk from './ui/Skeleton';
import LoadError from './ui/LoadError';
import ErrorBoundary from './ui/ErrorBoundary';
import Drawer from './ui/Drawer';
import Collapse from './ui/Collapse';
import LogTransaction from './LogTransaction';
import WhatsNewModal from './WhatsNewModal';
import WelcomeModal from './WelcomeModal';
import { shouldShowWhatsNew, markWhatsNewSeen } from '../lib/whatsNew';
import { upgradeNotice, dismissUpgradeNotice } from '../lib/appUpdate';
import Toast from './ui/Toast';
import api from '../api/client';
import BrandMark from './ui/BrandMark';
import { errorToast } from './ui/toastTone';
import { money } from '../lib/money';

// The sidebar groups pages by what people come to do. Same order in the phone's More sheet.
const NAV_GROUPS = [
  { key: 'nav_group_overview', items: [
    { id: 'dashboard',     nameKey: 'nav_dashboard',     icon: 'layout-dashboard', path: '/' },
    { id: 'insights',      nameKey: 'nav_insights',      icon: 'chart-column',     path: '/insights' },
  ] },
  { key: 'nav_group_money', items: [
    { id: 'expenses',      nameKey: 'nav_expenses',      icon: 'receipt',          path: '/expenses' },
    { id: 'income',        nameKey: 'nav_income',        icon: 'trending-up',      path: '/income' },
    { id: 'categories',    nameKey: 'nav_categories',    icon: 'grid-2x2',         path: '/categories' },
    { id: 'subscriptions', nameKey: 'nav_subscriptions', icon: 'repeat',           path: '/subscriptions' },
  ] },
  { key: 'nav_group_plan', items: [
    { id: 'savings',       nameKey: 'nav_savings',       icon: 'piggy-bank',       path: '/savings' },
    { id: 'loans',         nameKey: 'nav_loans',         icon: 'landmark',         path: '/loans' },
  ] },
];
const SETTINGS = { id: 'settings', nameKey: 'nav_settings', icon: 'settings', path: '/settings' };
const NAV = [...NAV_GROUPS.flatMap(g => g.items), SETTINGS];

// Phone tab bar: the two screens people open most, logging in the middle, and More for
// everything else (it opens the same grouped list the sidebar shows).
const TABS_START = [
  { id: 'dashboard', nameKey: 'tab_home',     icon: 'layout-dashboard', path: '/' },
  { id: 'expenses',  nameKey: 'nav_expenses', icon: 'receipt',          path: '/expenses' },
];
const TABS_END = [
  { id: 'insights',  nameKey: 'nav_insights', icon: 'chart-column',     path: '/insights' },
];

function useActiveNav() {
  const location = useLocation();
  const path = location.pathname;
  if (path === '/') return 'dashboard';
  const match = NAV.find(n => n.path !== '/' && path.startsWith(n.path));
  return match?.id || 'dashboard';
}

const CYCLE_PAGES = ['dashboard', 'insights', 'expenses', 'income', 'categories'];

function NavItem({ item, active, onClick }) {
  const { t } = useI18n();
  return (
    <NavLink to={item.path} end={item.path === '/'} onClick={onClick}
      className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
      <Icon name={item.icon} size={16} />
      <span>{t(item.nameKey)}</span>
      <span className="nav-dot" aria-hidden="true" />
    </NavLink>
  );
}

function NavList({ activeNav, onNavigate }) {
  const { t } = useI18n();
  return (
    <>
      {NAV_GROUPS.map(g => (
        <div key={g.key} className="nav-group">
          <div className="nav-group-label">{t(g.key)}</div>
          {g.items.map(n => <NavItem key={n.id} item={n} active={activeNav === n.id} onClick={onNavigate} />)}
        </div>
      ))}
    </>
  );
}

// While a page's own code is on its way: a title and a card, the shape every page starts with.
function PageSkeleton() {
  return (
    <div aria-hidden="true">
      <Sk width="38%" height={28} style={{ marginBottom: 8 }} />
      <Sk width="55%" height={13} style={{ marginBottom: 24 }} />
      <Sk height={260} radius={14} />
    </div>
  );
}

export default function Layout() {
  const { user } = useAuth();
  const activeNav = useActiveNav();
  const { t } = useI18n();
  const { failed: cycleFailed, reloadSettings } = useSettings();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  // Read straight from storage in the initial state rather than an effect, so the tour
  // never flashes in for someone who has already dismissed it.
  // Decision D: what's new is announced by a banner above the page, not a tour that takes
  // over the screen. The tour stays one click away from the banner.
  const [bannerOpen, setBannerOpen] = useState(shouldShowWhatsNew);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const dismissBanner = useCallback(() => { markWhatsNewSeen(); setBannerOpen(false); }, []);
  // The button that dismissed it goes with the banner, so focus moves to the page's title.
  const closeBanner = () => {
    const h1 = document.querySelector('.main h1');
    if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
    dismissBanner();
  };
  // null until /api/me answers. Tri-state on purpose: "not yet known" has to be distinct
  // from "not needed", or the what's-new tour flashes up in the gap before the welcome
  // resolves and the new user sees the wrong one first.
  const [showWelcome, setShowWelcome] = useState(null);
  // Confirms a silent service-worker update actually landed. upgradeNotice() is
  // idempotent, so StrictMode's double-invoked initialiser cannot swallow it.
  const [upgradedFrom, setUpgradedFrom] = useState(upgradeNotice);

  // The tab and window title name the page, so history, tab switchers and screen readers
  // can tell Expenses from Insights. Every page used to be just "SmartFin".
  const activeItem = NAV.find(n => n.id === activeNav);
  const pageTitle = activeItem ? t(activeItem.nameKey) : '';
  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} · SmartFin` : 'SmartFin';
  }, [pageTitle]);

  // A new page starts at its content. Focus used to stay on the menu link, so a keyboard user
  // walked the whole menu again and a screen reader said nothing had changed. <main> itself
  // takes it (named after the page), because its title may still be loading.
  const mainRef = useRef(null);
  const { pathname } = useLocation();
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  // Comes from the JWT, so it is available in the same render that authentication lands.
  const userId = user?.user_id;

  // Whether this ACCOUNT has been welcomed lives on the server, so the tour does not
  // reappear on a second device or after clearing site data.
  //
  // Keyed to the user id rather than firing once on mount. Mount-only was wrong for
  // sign-in *transitions*: Layout can mount in the same commit that authentication
  // resolves, and a /me sent in that window races the token reaching storage. It answered
  // 401, the catch below marked the account "already welcomed", and a genuinely new user
  // never saw the tour. Re-running when the identity changes also covers switching
  // accounts without a reload.
  useEffect(() => {
    if (!userId) return undefined;

    let cancelled = false;

    // One retry, because the only failure worth surviving here is a transient one at the
    // moment of sign-in. A second failure is treated as a real answer.
    const load = (retry = true) => {
      api.get('/me')
        .then(res => { if (!cancelled) setShowWelcome(!res.data.onboarded); })
        .catch(() => {
          if (cancelled) return;
          if (retry) return void setTimeout(() => load(false), 600);
          // Assume welcomed: wrongly skipping an introduction is a far smaller harm than
          // wrongly showing one to an established user every time the network hiccups.
          // onboarded_at stays NULL either way, so a real new user gets it next visit.
          setShowWelcome(false);
        });
    };

    load();
    return () => { cancelled = true; };
  }, [userId]);

  const finishWelcome = useCallback(() => {
    setShowWelcome(false);
    // Retire the what's-new tour in the same breath — see the render comment below.
    markWhatsNewSeen();
    setBannerOpen(false);
    setWhatsNewOpen(false);
    // Fire-and-forget: the tour is already closed, and failing to record it only means it
    // appears once more. Blocking the UI on this would be worse than that.
    api.post('/me/onboarded').catch(() => {});
  }, []);

  // A save from the log sheet is confirmed here, since the sheet itself has closed. Undo
  // deletes what was just created; the entry is real until then, so every screen shows it.
  const [logToast, setLogToast] = useState('');
  function handleSaved(saved) {
    window.dispatchEvent(new Event('smartfin:reload'));
    if (!saved?.id) return;
    const amount = money(saved.amount, Number.isInteger(saved.amount) ? 0 : 2);
    setLogToast({
      text: t('log_saved').replace('{amount}', amount),
      action: {
        label: t('common_undo'),
        onClick: async () => {
          setLogToast('');
          try {
            await api.delete(`/${saved.kind === 'income' ? 'income' : 'expenses'}/${saved.id}`);
            window.dispatchEvent(new Event('smartfin:reload'));
            setLogToast({ text: t('log_undone'), tone: 'info' });
          } catch {
            setLogToast(errorToast(t('log_undo_err')));
          }
        },
      },
    });
  }

  // Pages with their own "Add" button open this same sheet, so there is one way to log.
  useEffect(() => {
    const open = () => setLogOpen(true);
    window.addEventListener('smartfin:log', open);
    return () => window.removeEventListener('smartfin:log', open);
  }, []);

  return (
    <div className="app">
      {/* Not a plain #main link: Settings reads the address's hash. */}
      <a href="#main" className="btn skip-link" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>
        {t('skip_to_content')}
      </a>
      {/* ── Desktop sidebar ── */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandMark size={32} />
          <div className="stack">
            <span className="brand-name">SmartFin</span>
            <span className="brand-tag">{t('brand_tagline')}</span>
          </div>
        </div>
        <div className="sidebar-log-wrap">
          <button type="button" className="btn primary sidebar-log" onClick={() => setLogOpen(true)}>
            <Icon name="plus" size={16} /> {t('nav_log')}
          </button>
        </div>

        <nav className="sidebar-nav" aria-label={t('nav_menu')}>
          <NavList activeNav={activeNav} />
        </nav>

        <div className="sidebar-foot">
          <NavItem item={SETTINGS} active={activeNav === 'settings'} />
          <div className="app-version">v{__APP_VERSION__}</div>
        </div>
      </aside>

      {/* ── Main content ── */}
      <main className="main" id="main" ref={mainRef} tabIndex={-1} aria-label={pageTitle || undefined}>
        <div className="topbar-mobile">
          <BrandMark size={28} />
          <span className="brand-name">SmartFin</span>
        </div>

        <div className="container">
          <Collapse open={bannerOpen && showWelcome === false}>
            <section className="news-banner" aria-labelledby="news-title">
              <Icon name="landmark" size={18} className="news-icon" />
              <div className="news-text">
                <h2 id="news-title">{t('whatsnew_intro_title')}</h2>
                <p>{t('news_banner_body')}</p>
                <div className="news-actions">
                  <NavLink to="/settings" className="btn primary" onClick={dismissBanner}>{t('news_banner_setup')}</NavLink>
                  <button type="button" className="btn ghost" onClick={() => { closeBanner(); setWhatsNewOpen(true); }}>
                    {t('news_banner_more')}
                  </button>
                </div>
              </div>
              <button type="button" className="btn ghost icon row-icon-btn news-close" onClick={closeBanner} aria-label={t('news_banner_dismiss')}>
                <Icon name="x" size={16} />
              </button>
            </section>
          </Collapse>
          {/* These pages cut time into cycles, so a guessed start day can show the wrong one. */}
          {cycleFailed && CYCLE_PAGES.includes(activeNav) && (
            <LoadError stale title={t('cycle_err_banner')} onRetry={reloadSettings} />
          )}
          {/* Keyed by page, so one that failed does not take the next one down with it. */}
          <ErrorBoundary key={activeNav} fallback={
            <div className="card"><LoadError title={t('page_err')} onRetry={() => window.location.reload()} /></div>
          }>
            <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {/* ── Phone tab bar ── */}
      <nav className="mobile-nav" aria-label={t('nav_menu')}>
        {TABS_START.map(n => (
          <NavLink key={n.id} to={n.path} end={n.path === '/'}
            className={`mobile-nav-item ${activeNav === n.id ? 'active' : ''}`}
            aria-current={activeNav === n.id ? 'page' : undefined}>
            <Icon name={n.icon} size={20} />
            <span>{t(n.nameKey)}</span>
          </NavLink>
        ))}
        <button type="button" className="mobile-nav-item mobile-nav-log" onClick={() => setLogOpen(true)}>
          <span className="mobile-nav-log-btn"><Icon name="plus" size={22} /></span>
          <span>{t('tab_log')}</span>
        </button>
        {TABS_END.map(n => (
          <NavLink key={n.id} to={n.path}
            className={`mobile-nav-item ${activeNav === n.id ? 'active' : ''}`}
            aria-current={activeNav === n.id ? 'page' : undefined}>
            <Icon name={n.icon} size={20} />
            <span>{t(n.nameKey)}</span>
          </NavLink>
        ))}
        <button type="button" aria-haspopup="dialog" aria-expanded={drawerOpen}
          className={`mobile-nav-item ${['dashboard', 'expenses', 'insights'].includes(activeNav) ? '' : 'active'}`}
          onClick={() => setDrawerOpen(true)}>
          <Icon name="menu" size={20} />
          <span>{t('tab_more')}</span>
        </button>
      </nav>

      {/* ── More (phone): every page, grouped as in the sidebar ── */}
      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} label={t('tab_more')}>
        <div className="drawer-head">
          <BrandMark size={28} />
          <span className="brand-name">SmartFin</span>
          <button type="button" className="btn ghost icon drawer-close" onClick={() => setDrawerOpen(false)} aria-label={t('common_close')}>
            <Icon name="x" size={18} />
          </button>
        </div>
        <nav className="drawer-nav" aria-label={t('nav_menu')}>
          <NavList activeNav={activeNav} onNavigate={() => setDrawerOpen(false)} />
          <div className="nav-group">
            <NavItem item={SETTINGS} active={activeNav === 'settings'} onClick={() => setDrawerOpen(false)} />
          </div>
        </nav>
        <div className="app-version">v{__APP_VERSION__}</div>
      </Drawer>

      <Toast
        msg={upgradedFrom ? t('update_toast').replace('{version}', __APP_VERSION__) : ''}
        onDone={() => { dismissUpgradeNotice(); setUpgradedFrom(null); }}
      />

      <Toast msg={logToast} onDone={() => setLogToast('')} />

      {/* ── First-run welcome, once per account ── */}
      <WelcomeModal open={showWelcome === true} onFinish={finishWelcome} />

      {/* ── One-time tour for the bank-sync update ──
          Held back until the welcome has been resolved, so a brand-new account is never
          shown two stacked tours. finishWelcome also retires this one: the welcome already
          covers sync, and following an introduction with "what's new" makes no sense to
          someone for whom all of it is new. */}
      <WhatsNewModal
        open={whatsNewOpen}
        onClose={() => setWhatsNewOpen(false)}
      />

      {/* ── Log transaction bottom sheet ── */}
      <LogTransaction
        open={logOpen}
        onClose={() => setLogOpen(false)}
        onSaved={handleSaved}
      />
    </div>
  );
}
