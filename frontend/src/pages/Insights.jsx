import { useEffect, useMemo, useLayoutEffect, useRef, useState, useCallback } from 'react';
import api from '../api/client';
import Icon from '../components/ui/Icon';
import PageHeader from '../components/ui/PageHeader';
import Sk from '../components/ui/Skeleton';
import { useI18n } from '../context/I18nContext';
import { useSettings } from '../context/SettingsContext';
import { currentCycle, getRecentCycles } from '../lib/cycle';
import { usePeriodParam } from '../lib/usePeriodParam';
import { money as fmt, moneySigned as fmtSign } from '../lib/money';
import { catIcon, catColor } from '../lib/categories';
import PeriodPicker from '../components/ui/PeriodPicker';
import EmptyState from '../components/ui/EmptyState';
import * as m from 'motion/react-m';
import FillIn from '../components/ui/FillIn';
import { IntroContext, useIntro } from '../lib/intro';
import { barFill, lineDraw, dotLand } from '../lib/motion';


// Period options come from lib/cycle.getRecentCycles — see Dashboard.

/* ---------- Spending by category: a ranked list ---------- */
// Bars are scaled to the largest category, so the order and the gaps read at a glance;
// each row says its share of the total and how it compares with the previous period.
function CategoryBars({ data, t }) {
  const rows = useMemo(() => (data.by_category || [])
    .filter(c => c.spent > 0)
    .map(c => ({ id: c.category_id, name: c.name, color: catColor(c.name), value: c.spent, prev: c.prev_spent }))
    .sort((a, b) => b.value - a.value), [data]);
  const total = rows.reduce((s, x) => s + x.value, 0);
  const max = rows[0]?.value || 1;
  // A category below zero (a loan received, refunds) has no bar, so the total says what it lacks.
  const credits = (data.by_category || []).reduce((s, c) => s + Math.min(0, c.spent), 0);

  return (
    <section className="card card-pad-lg" aria-labelledby="ins-cats">
      <div className="between" style={{ marginBottom: 14, alignItems: 'baseline' }}>
        <h2 className="h2" id="ins-cats">{t('ins_cats_title')}</h2>
        {rows.length > 0 && <span className="muted mono tnum" style={{ fontSize: 'var(--fs-meta)' }}>{fmt(total)}</span>}
      </div>
      {credits < -0.5 && <p className="muted" style={{ margin: '-8px 0 14px', fontSize: 'var(--fs-xs)' }}>{t('ins_cats_credits').replace('{amount}', () => `\u2066${fmt(-credits)}\u2069`)}</p>}
      {rows.length === 0 ? (
        <p className="muted" style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>{t('ins_donut_empty')}</p>
      ) : (
        <ol className="ins-bars">
          {rows.map((r, i) => {
            const share = total ? Math.round((r.value / total) * 100) : 0;
            const delta = r.prev ? ((r.value - r.prev) / r.prev) * 100 : null;
            return (
              <li key={r.id}>
                <span className="ins-bar-name"><Icon name={catIcon(r.name)} size={14} color={r.color} /> {t(r.name)}</span>
                <span className="ins-bar-amt mono tnum">{fmt(r.value)}</span>
                <FillIn as="span" className="ins-bar-track" aria-hidden="true">
                  <m.span className="ins-bar-fill" variants={barFill} custom={i} style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: r.color }} />
                </FillIn>
                <span className="ins-bar-meta">
                  {t('ins_share').replace('{n}', share)}
                  {delta != null && Math.abs(delta) >= 1 && (
                    <> · <span className={delta > 0 ? 'ins-up' : 'ins-down'}>
                      {t(delta > 0 ? 'ins_vs_prev_up' : 'ins_vs_prev_down').replace('{n}', Math.abs(Math.round(delta)))}
                    </span></>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ---------- Momentum ---------- */
/** An element's width in px, known before the first paint and followed as it changes. */
function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(Math.round(ref.current.clientWidth));
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [ref]);
  return width;
}

/**
 * Spending so far against the server's ideal curve, up to today. The chart and the "Spending
 * pace" card both read this, so they cannot disagree. The card used to divide the total by the
 * day, which counts rent paid on the 1st as if it were spent again every day, and warned people
 * who were under their target.
 */
function paceToday(data) {
  const target = data.pacing_target?.total || 0;
  const ideal = Array.isArray(data.ideal) && data.ideal.length === data.days_in_cycle ? data.ideal : [];
  const spent = (data.daily || []).slice(0, data.cycle_day).reduce((sum, v) => sum + (v ?? 0), 0);
  return { target, ideal, spent, diff: spent - (ideal[data.cycle_day - 1] ?? target) };
}

// Axis amounts at a precision that keeps the five labels apart: "₪0k" five times is no axis.
function axisLabel(v, max) {
  if (max < 1000) return `₪${Math.round(v)}`;
  if (max < 8000) return `₪${(v / 1000).toFixed(1)}k`;
  return `₪${Math.round(v / 1000)}k`;
}

function MomentumChart({ data, t }) {
  // The target and the ideal curve both come from the server now (forecastMath.pacingTarget
  // / momentumIdeal). They used to be `budget_total || three_mo_avg_total` with the curve
  // rebuilt here from dow_weights — which meant the target covered only budgeted categories
  // while the line below sums all of them, and the curve smeared fixed costs evenly across
  // a month they land on the 1st of. Keeping the arithmetic on one side of the wire is also
  // what stops this drifting from the backend the way the dashboard sparkline did.
  const pacing = data.pacing_target || null;
  const { target, ideal: idealCurve, spent: todayValue, diff: overUnder } = paceToday(data);
  const cum = [];
  let running = 0;
  for (const v of data.daily) {
    if (v == null) cum.push(null);
    else { running += v; cum.push(running); }
  }

  // Drawn at the size it is shown, one unit to a pixel, so its labels are the size they say
  // at every width. A fixed viewBox shrank them to 8px in the desktop column.
  const plotRef = useRef(null);
  const W = useWidth(plotRef) || 360, H = 230;
  // The left side holds the widest amount label, "₪12.5k", and its gap.
  const padL = 50, padR = 14, padT = 12, padB = 28;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const yMax = Math.max(target || 1, ...cum.filter(v => v != null), 1) * 1.05;
  const x = (i) => padL + (innerW * i) / Math.max(1, data.days_in_cycle - 1);
  const y = (v) => padT + innerH - (v / yMax) * innerH;

  const pts = cum.map((v, i) => v == null ? null : [x(i), y(v)]).filter(Boolean);
  const linePath = pts.map((p, i) => (i === 0 ? `M${p[0]},${p[1]}` : `L${p[0]},${p[1]}`)).join(' ');
  const areaPath = pts.length ? `${linePath} L${pts[pts.length - 1][0]},${y(0)} L${pts[0][0]},${y(0)} Z` : '';

  const idealPath = target > 0 && idealCurve.length
    ? idealCurve.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(v)}`).join(' ')
    : '';
  const idealEnd = [x(data.days_in_cycle - 1), y(target)];

  // The day being read (an index), by mouse, finger or keyboard. Days still to come have
  // nothing to show, so the last one with spending is as far as any of them goes.
  const lastDay = cum.findLastIndex(v => v != null);
  const [picked, setPicked] = useState(null);
  const day = picked == null || lastDay < 0 ? null : Math.min(picked, lastDay);
  const pickAt = (e) => {
    if (lastDay < 0) return;
    const rect = plotRef.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const at = Math.round(((px - padL) / innerW) * (data.days_in_cycle - 1));
    setPicked(Math.max(0, Math.min(lastDay, at)));
  };
  // A finger leaves the chart the moment it lifts, so what a tap showed stays until a tap
  // somewhere else. A mouse clears it by leaving.
  useEffect(() => {
    if (picked == null) return undefined;
    const outside = (e) => { if (!plotRef.current?.contains(e.target)) setPicked(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [picked]);
  // The label sits in the half of the chart the line is not in, so it never covers the point.
  const labelLow = day != null && y(cum[day]) < padT + innerH / 2;

  const isOver = overUnder > 0;

  // What the target is made of, said plainly. "₪3,400 target" was ambiguous even when the
  // number was right, and it is the sentence that has to carry the fix: the target is the
  // user's budgets where they set them and their own typical spending everywhere else.
  const targetNote = !pacing || pacing.budgeted_categories === 0
    ? t('ins_mom_target_habit')
    : pacing.habit > 0
      ? t('ins_mom_target_mix')
          .replace('{budgeted}', fmt(pacing.budgeted))
          .replace('{habit}', fmt(pacing.habit))
      : t('ins_mom_target_budget');

  return (
    <div className="card card-pad-lg">
      <div className="between" style={{ marginBottom: 4 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 className="h2">{t('ins_mom_title')}</h2>
          <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            {target > 0 ? t('ins_mom_sub').replace('{target}', fmt(target)) : t('ins_mom_sub_none')}
          </span>
          {target > 0 && <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{targetNote}</span>}
          {data.one_offs > 0 && <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}>{t('ins_mom_once')}</span>}
        </div>
        {target > 0 && (
          <span className={`chip ${isOver ? 'down' : 'up'}`}>
            <Icon name={isOver ? 'trending-up' : 'trending-down'} size={11} />
            {isOver ? t('ins_mom_over') : t('ins_mom_under')} {fmt(Math.abs(overUnder))}
          </span>
        )}
      </div>

      <div ref={plotRef} className="mom-plot"
           onPointerDown={pickAt} onPointerMove={pickAt} onPointerCancel={() => setPicked(null)}
           onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPicked(null); }}>
        <FillIn as="svg" aria-hidden="true" viewBox={`0 0 ${W} ${H}`}
             // The chart runs left to right in Hebrew too; without this its labels anchor backwards.
             style={{ width: '100%', height: 'auto', display: 'block', direction: 'ltr' }}>
          <defs>
            <linearGradient id="mom-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--emerald)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--emerald)" stopOpacity="0" />
            </linearGradient>
            {/* Uncovers the spending line day by day, over the target line that is already there. */}
            <clipPath id="mom-reveal"><m.rect x={0} y={0} width={W} height={H} variants={lineDraw} style={{ originX: 0 }} /></clipPath>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((g, i) => (
            <g key={i}>
              <line x1={padL} x2={W - padR} y1={padT + innerH * (1 - g)} y2={padT + innerH * (1 - g)}
                    stroke="var(--row-divider, var(--line))" strokeWidth="1" />
              <text x={padL - 8} y={padT + innerH * (1 - g) + 3} textAnchor="end"
                    fontSize="12" fill="var(--text-2)">
                {axisLabel(yMax * g, yMax)}
              </text>
            </g>
          ))}

          {Array.from({ length: data.days_in_cycle }).map((_, i) => (
            (i % 5 === 0 || i === data.days_in_cycle - 1) && (
              <text key={i} x={x(i)} y={H - 8} textAnchor="middle"
                    fontSize="12" fill="var(--text-2)">{i + 1}</text>
            )
          ))}

          {target > 0 && (
            <>
              <path d={idealPath} fill="none"
                    stroke="var(--text-3)" strokeWidth="1.5" strokeDasharray="4 4" />
              <text x={idealEnd[0] - 8} y={idealEnd[1] - 6} textAnchor="end"
                    fontSize="12" fill="var(--text-2)">{t('ins_mom_ideal')}</text>
            </>
          )}

          <g clipPath="url(#mom-reveal)">
            {areaPath && <path d={areaPath} fill="url(#mom-fill)" />}
            {linePath && <path d={linePath} fill="none" stroke="var(--emerald)" strokeWidth="2"
                               strokeLinecap="round" strokeLinejoin="round" />}
          </g>

          {pts.length > 0 && (
            <g>
              <line x1={pts[pts.length - 1][0]} x2={pts[pts.length - 1][0]}
                    y1={padT} y2={padT + innerH}
                    stroke="var(--emerald)" strokeWidth="1" strokeDasharray="2 3" opacity="0.5" />
              <m.circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={4.5} variants={dotLand}
                      fill="var(--emerald)" stroke="var(--card)" strokeWidth="2" />
            </g>
          )}

          {day != null && (
            <g>
              <line x1={x(day)} x2={x(day)} y1={padT} y2={padT + innerH}
                    stroke="var(--text-2)" strokeWidth="1" opacity="0.4" />
              <circle cx={x(day)} cy={y(cum[day])} r="4"
                      fill="var(--card)" stroke="var(--emerald)" strokeWidth="2" />
            </g>
          )}
        </FillIn>

        {/* What the keyboard and screen readers use: one arrow key press, or one swipe, per day. */}
        {lastDay >= 0 && (
          <input type="range" className="mom-range" dir="ltr" min={1} max={lastDay + 1} step={1}
            value={(day ?? lastDay) + 1}
            aria-label={t('ins_mom_by_day')}
            aria-valuetext={`${t('ins_mom_day')} ${(day ?? lastDay) + 1}: ${fmt(cum[day ?? lastDay])}`}
            onChange={(e) => setPicked(Number(e.target.value) - 1)}
            onFocus={() => setPicked(p => p ?? lastDay)}
            onBlur={() => setPicked(null)}
            onKeyDown={(e) => { if (e.key === 'Escape') setPicked(null); }} />
        )}

        {day != null && (
          <div className="mom-label" aria-hidden="true" style={{
            // Shifted back by the same share of its own width, so it stays inside at both ends.
            left: `${(x(day) / W) * 100}%`, transform: `translateX(-${(x(day) / W) * 100}%)`,
            ...(labelLow ? { bottom: `${((padB + 8) / H) * 100}%` } : { top: 8 }),
          }}>
            <span className="muted-2">{t('ins_mom_day')} {day + 1}</span>
            <span className="mono tnum" style={{ fontWeight: 700 }} dir="ltr">
              {fmt(cum[day])}
            </span>
          </div>
        )}
      </div>

      <div className="legend" style={{ marginTop: 14, gap: 16 }}>
        <div><span className="dot" style={{ background: 'var(--emerald)' }} /> {t('ins_mom_legend_cum')}</div>
        {target > 0 && <div><span style={{ width: 14, height: 1.5, background: 'var(--text-3)', display: 'inline-block' }} /> {t('ins_mom_legend_ideal')}</div>}
        <div className="muted" style={{ marginInlineStart: 'auto', fontSize: 'var(--fs-xs)' }}>
          {t(target > 0 ? 'ins_mom_summary' : 'ins_mom_summary_none')
            .replace('{v}', fmt(todayValue))
            .replace('{t}', fmt(target))
            .replace('{d}', data.cycle_day)
            .replace('{n}', data.days_in_cycle)}
        </div>
      </div>
    </div>
  );
}

/* ---------- Trend bars ---------- */
function TrendBars({ data, t }) {
  const rows = (data.by_category || [])
    .filter(c => c.spent > 0 || c.three_mo_avg > 0)
    .map((c) => {
      const delta = c.spent - c.three_mo_avg;
      const deltaPct = c.three_mo_avg ? (delta / c.three_mo_avg) * 100 : (c.spent > 0 ? 100 : 0);
      return { ...c, color: catColor(c.name), icon: catIcon(c.name), delta, deltaPct,
        label: c.three_mo_avg ? `${delta > 0 ? '+' : ''}${deltaPct.toFixed(0)}%` : t('ins_trend_new') };
    })
    .sort((a, b) => b.deltaPct - a.deltaPct);

  if (rows.length === 0) {
    return (
      <div className="card card-pad-lg">
        <h2 className="h2">{t('ins_trend_title')}</h2>
        <div className="muted" style={{ marginTop: 16, fontSize: 'var(--fs-meta)' }}>{t('ins_trend_empty')}</div>
      </div>
    );
  }

  const maxAbs = Math.max(...rows.map(r => Math.abs(r.deltaPct)), 30);

  return (
    <div className="card card-pad-lg">
      <div className="between" style={{ marginBottom: 14 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 className="h2">{t('ins_trend_title')}</h2>
          <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>{t('ins_trend_sub')}</span>
        </div>
        <div className="legend">
          <div><span className="dot" style={{ background: 'var(--rose)' }} /> {t('ins_trend_up')}</div>
          <div><span className="dot" style={{ background: 'var(--emerald)' }} /> {t('ins_trend_down')}</div>
        </div>
      </div>

      <div className="stack trend-list" style={{ gap: 10 }}>
        {rows.map((r, i) => {
          const widthPct = (Math.abs(r.deltaPct) / maxAbs) * 50;
          const isUp = r.delta > 0;
          // A category with no history is neither up nor down.
          const barColor = !r.three_mo_avg ? 'var(--text-2)' : isUp ? 'var(--rose)' : 'var(--emerald)';
          return (
            <div key={r.category_id} className="trend-row">
              <div className="trend-name row" style={{ gap: 10, minWidth: 0 }}>
                <div className="cat-icon" style={{ width: 28, height: 28, color: r.color }}>
                  <Icon name={r.icon} size={14} />
                </div>
                <span style={{ fontSize: 'var(--fs-meta)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t(r.name)}
                </span>
                <span className="trend-pct-mobile mono tnum" style={{ marginInlineStart: 'auto', fontSize: 'var(--fs-xs)', fontWeight: 700, color: barColor }}>
                  {r.label}
                </span>
                <span className="trend-amt-mobile mono tnum" style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-3)' }} dir="ltr">
                  {fmt(r.spent)}
                </span>
              </div>
              <div className="trend-bar-wrap">
                <FillIn className="trend-bar">
                  <div className="trend-bar-axis" />
                  {/* Grows out of the middle axis, to the side it points at. */}
                  <m.div variants={barFill} custom={i} style={{
                    position: 'absolute', top: 3, bottom: 3, originX: isUp ? 0 : 1,
                    left: isUp ? '50%' : `${50 - widthPct}%`,
                    width: `${widthPct}%`,
                    background: barColor, opacity: 0.85,
                    borderRadius: isUp ? '0 4px 4px 0' : '4px 0 0 4px',
                    transition: 'width .3s ease-out',
                  }} />
                  <span className="trend-pct-desktop mono tnum" style={{
                    position: 'absolute', top: '50%',
                    left: isUp ? `calc(50% + ${widthPct}% + 8px)` : `calc(${50 - widthPct}% - 8px)`,
                    transform: isUp ? 'translateY(-50%)' : 'translate(-100%, -50%)',
                    fontSize: 'var(--fs-xs)', fontWeight: 600, color: barColor, whiteSpace: 'nowrap',
                  }}>
                    {r.label}
                  </span>
                </FillIn>
              </div>
              <div className="trend-amt-desktop mono tnum" style={{ fontSize: 'var(--fs-meta)', textAlign: 'end' }}>
                <span style={{ fontWeight: 600 }}>{fmt(r.spent)}</span>
                {r.three_mo_avg > 0 && <span className="muted-2" style={{ fontSize: 'var(--fs-xs)' }}> / {fmt(r.three_mo_avg)}</span>}
              </div>
            </div>
          );
        })}
      </div>

      <style>{`
        .trend-row {
          display: grid;
          grid-template-columns: 160px minmax(0, 1fr) 130px;
          gap: 14px;
          align-items: center;
        }
        .trend-bar { position: relative; height: 22px; background: var(--input-bg); border-radius: 6px; }
        .trend-bar-axis { position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--line-2); }
        .trend-pct-mobile, .trend-amt-mobile { display: none; }
        @media (max-width: 640px) {
          .trend-row {
            grid-template-columns: minmax(0, 1fr);
            gap: 6px;
          }
          .trend-bar { height: 6px; border-radius: 999px; }
          .trend-pct-desktop, .trend-amt-desktop { display: none; }
          .trend-pct-mobile, .trend-amt-mobile { display: inline; }
        }
      `}</style>
    </div>
  );
}

/* ---------- Smart insights ---------- */
function SmartInsights({ data, t }) {
  const pace = paceToday(data);

  const cats = (data.by_category || [])
    .map(c => ({ ...c, delta: c.three_mo_avg ? ((c.spent - c.three_mo_avg) / c.three_mo_avg) * 100 : 0 }))
    .filter(c => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);
  const top = cats[0];
  const topPct = top && top.three_mo_avg ? ((top.spent - top.three_mo_avg) / top.three_mo_avg) * 100 : 0;

  const we = data.weekend_daily_avg || 0;
  const wd = data.weekday_daily_avg || 0;
  const wkndPct = wd > 0 ? ((we - wd) / wd) * 100 : 0;
  const isWkndHigher = wkndPct > 0;
  // A percentage difference between two daily averages is only worth showing once both
  // sides rest on a few days. Early in the month one weekend and a quiet Monday produce a
  // confident-looking "+900% on weekends" that means nothing, and a near-zero weekday
  // average makes the ratio explode no matter how small the actual shekel gap is. The
  // absolute per-day gap is shown alongside for the same reason. Nothing at all on one side is
  // missing data more often than a habit: "100% less on weekends" after one weekday purchase.
  const wkndReliable = (data.weekend_days_elapsed ?? 0) >= 2 && (data.weekday_days_elapsed ?? 0) >= 3 && wd > 0 && we > 0;

  const cards = [];

  if (pace.target > 0 && data.cycle_day > 0) {
    const gap = Math.round(pace.diff);
    const closed = data.cycle_day >= data.days_in_cycle;
    const state = gap > 0 ? 'over' : gap < 0 ? 'under' : 'even';
    cards.push({
      toneVar: gap > 0 ? 'amber' : 'emerald', icon: gap > 0 ? 'trending-up' : 'trending-down', title: t('ins_burn_title'),
      body: t(`ins_burn_${closed ? 'closed_' : ''}${state}`)
        .replace('{spent}', fmt(pace.spent))
        .replace('{gap}', fmt(Math.abs(gap)))
        .replace('{target}', fmt(pace.target)),
      stat: null,
    });
  }

  if (top) {
    cards.push({
      tone: topPct > 0 ? 'down' : 'up', toneVar: topPct > 0 ? 'rose' : 'emerald',
      icon: catIcon(top.name), title: t('ins_top_title'),
      body: (
        <>{t('ins_top_pre')} <strong>{fmt(top.spent)}</strong> {t('ins_top_on')} <strong>{t(top.name)}</strong> {t('ins_top_this_month')}
        {top.three_mo_avg > 0 && Math.abs(topPct) >= 1 && (
          <>{t('ins_top_which_is')} <strong style={{ color: topPct > 0 ? 'var(--rose)' : 'var(--emerald)' }}>
            {topPct > 0 ? '+' : ''}{topPct.toFixed(0)}%</strong> {topPct > 0 ? t('ins_top_higher') : t('ins_top_lower')}</>
        )}.</>
      ),
      stat: <span className="mono tnum">{fmt(top.spent)}</span>,
    });
  }

  if (wkndReliable) {
    cards.push({
      tone: 'idg', toneVar: 'indigo', icon: 'calendar-days', title: t('ins_wknd_title'),
      body: (
        <>{t('ins_wknd_pre')} <strong>{Math.abs(wkndPct).toFixed(0)}% {isWkndHigher ? t('ins_wknd_more') : t('ins_wknd_less')}</strong> {t('ins_wknd_post')}{' '}
        <span className="muted">({fmtSign(we - wd)} {t('ins_wknd_per_day')} · {fmt(we)} {t('ins_wknd_vs')} {fmt(wd)})</span></>
      ),
      stat: null,
    });
  }

  if (cards.length === 0) {
    return <div className="card card-pad muted" style={{ fontSize: 'var(--fs-sm)' }}>{t('ins_smart_empty')}</div>;
  }

  return (
    <div className="grid grid-3">
      {cards.map((c, i) => (
        <div key={i} className="card card-pad"
             style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="between">
            <div className="row" style={{ gap: 10 }}>
              <div className="cat-icon" style={{
                width: 34, height: 34,
                background: `var(--${c.toneVar}-soft)`,
                color: `var(--${c.toneVar})`,
              }}>
                <Icon name={c.icon} size={16} />
              </div>
              <h3 style={{ margin: 0, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{c.title}</h3>
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600 }}>{c.stat}</div>
          </div>
          <p style={{ margin: 0, fontSize: 'var(--fs-sm)', lineHeight: 1.55, color: 'var(--text-1)' }}>{c.body}</p>
        </div>
      ))}
    </div>
  );
}


/* ---------- Page ---------- */
export default function Insights() {
  const { lang, t } = useI18n();
  const { settings } = useSettings();
  const months = useMemo(() => getRecentCycles(4, settings, lang), [settings, lang]);
  const [month, setMonth] = usePeriodParam(months, currentCycle(settings));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const intro = useIntro('insights', !loading && !!data);
  const abortRef = useRef(null);

  const load = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    api.get(`/insights?month=${month}`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) { setData(r.data); setError(null); } })
      .catch(err => {
        if (controller.signal.aborted || err.code === 'ERR_CANCELED') return;
        console.error('insights load error:', err);
        setError(err?.response?.data?.error || t('ins_err_default'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
  }, [month]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    window.addEventListener('smartfin:reload', load);
    return () => window.removeEventListener('smartfin:reload', load);
  }, [load]);


  const sel = months.find(m => m.iso === month);

  return (
    <IntroContext value={intro}>
    <div className="view-enter ins-page">
      <PageHeader
        title={t('ins_title')}
        sub={t('ins_sub').replace('{period}', sel?.full || month)}
        actions={
          <>
            <PeriodPicker options={months} value={month} onChange={setMonth} showRange={false} />
          </>
        }
      />

      {error ? (
        <div className="card">
          <EmptyState tone="error" icon="wifi-off" title={t('ins_err_title')} body={error}
            action={<button className="btn primary" onClick={load}><Icon name="refresh-cw" size={14} /> {t('ins_retry')}</button>} />
        </div>
      ) : loading || !data ? (
        <div className="stack" style={{ gap: 18 }}>
          <div className="grid ins-row-1" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr)', gap: 18 }}>
            <Sk height={300} radius={14} />
            <Sk height={300} radius={14} />
          </div>
          <Sk height={320} radius={14} />
          <div className="grid grid-3" style={{ gap: 18 }}>
            <Sk height={140} radius={14} /><Sk height={140} radius={14} /><Sk height={140} radius={14} />
          </div>
        </div>
      ) : (
        <div className="ins-stack" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section aria-labelledby="ins-standout">
            <h2 className="h2" id="ins-standout" style={{ marginBottom: 12 }}>{t('ins_smart_title')}</h2>
            <SmartInsights data={data} t={t} />
          </section>

          <div className="grid ins-row-1" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr)', gap: 18, alignItems: 'start' }}>
            <CategoryBars data={data} t={t} />
            <MomentumChart data={data} t={t} />
          </div>

          <TrendBars data={data} t={t} />
        </div>
      )}


      <style>{`
        @media (max-width: 980px) { .ins-row-1 { grid-template-columns: minmax(0, 1fr) !important; } }
        @media (max-width: 640px) {
          .ins-page .seg { flex: 1 1 100%; display: flex; }
          .ins-page .seg button { flex: 1; }
          .ins-page .card.card-pad-lg { padding: 16px !important; }
        }
      `}</style>
    </div>
    </IntroContext>
  );
}
