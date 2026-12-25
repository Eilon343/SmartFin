"""The bot's totals against the app's: same day, same window, same rows."""
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.database.DatabaseManager import DatabaseManager
from app.services import cycle

NIGHT = datetime(2026, 10, 31, 22, 30, tzinfo=timezone.utc)  # 1 November 00:30 in Israel


def manager(fetchone=(0,), rowcount=1):
    db = DatabaseManager("h", "u", "p", "d")
    cur = MagicMock(rowcount=rowcount)
    cur.execute, cur.fetchall = AsyncMock(), AsyncMock(return_value=[])
    cur.fetchone = AsyncMock(return_value=fetchone)
    conn = MagicMock(begin=AsyncMock(), commit=AsyncMock(), rollback=AsyncMock())
    conn.cursor.return_value.__aenter__ = AsyncMock(return_value=cur)
    conn.cursor.return_value.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.acquire.return_value.__aenter__ = AsyncMock(return_value=conn)
    pool.acquire.return_value.__aexit__ = AsyncMock(return_value=False)
    db.pool = pool
    db.get_cycle_settings = AsyncMock(return_value={"cycle_anchor_day": 10, "salary_day": 10})
    return db, cur, conn


def test_after_midnight_it_is_already_the_new_day():
    assert cycle.today_local(NIGHT) == date(2026, 11, 1)
    assert cycle.now_for_sql(NIGHT) == "2026-11-01 00:00:00"
    assert cycle.now_for_sql(datetime(2026, 11, 1, 10, 15, tzinfo=timezone.utc)) == "2026-11-01 10:15:00"


@pytest.mark.asyncio
async def test_this_month_includes_everything_logged_today():
    db, cur, _ = manager()
    with patch.object(cycle, "today_local", return_value=date(2026, 11, 15)):
        await db.get_dynamic_financial_context(1, "current_month")
    sql, params = cur.execute.await_args_list[0].args
    assert "BETWEEN" not in sql
    assert params == [1, date(2026, 11, 10), date(2026, 11, 16)]


@pytest.mark.asyncio
async def test_the_trend_is_by_cycle():
    db, cur, _ = manager()
    await db.get_dynamic_financial_context(1, "last_3_months")
    sql, params = next(c.args for c in cur.execute.await_args_list if "month_period" in c.args[0])
    assert "DATE_SUB" in sql and params[0] == 9
    assert sql.count("%s") == len(params)


@pytest.mark.asyncio
async def test_budget_spending_leaves_out_savings_and_the_future():
    db, cur, _ = manager()
    c = cycle.resolve_cycle("2026-11", {"cycle_anchor_day": 10})
    with patch.object(cycle, "today_local", return_value=date(2026, 11, 15)):
        await db.get_category_spending(1, "Food", c)
    sql, params = cur.execute.await_args.args
    assert "is_virtual = FALSE" in sql
    assert params[-1] == date(2026, 11, 16)


@pytest.mark.asyncio
async def test_a_deposit_leaves_a_transfer_behind():
    db, cur, conn = manager()
    assert await db.deposit_to_savings_goal(1, 5, 300) is True
    assert "UPDATE savings_goals" in cur.execute.await_args_list[0].args[0]
    assert "INSERT INTO expenses" in cur.execute.await_args_list[1].args[0]
    conn.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_a_deposit_to_someone_elses_goal_changes_nothing():
    db, cur, conn = manager(rowcount=0)
    assert await db.deposit_to_savings_goal(1, 5, 300) is False
    assert cur.execute.await_count == 1
    conn.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_carry_over_matches_the_app():
    # 1000 a cycle since August: 400 left, then 700 over, then 200 left. An overrun costs what
    # was carried and never goes below zero.
    db, cur, _ = manager(fetchone=(1000, 1, 3, "2026-08"))
    cur.fetchall = AsyncMock(return_value=[("2026-08", 600), ("2026-09", 1700), ("2026-10", 800)])
    c = cycle.resolve_cycle("2026-11", {"cycle_anchor_day": 10})
    assert await db.get_budget_carry(1, "Food", c) == 200
