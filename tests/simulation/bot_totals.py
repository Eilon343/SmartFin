"""The bot's own answer to "how much did I spend this month", for the simulation.

Reads {"user", "now"} as JSON lines and answers {"spent", "goal"} for that moment.
Usage: bot_totals.py <repo root> <database>
"""
import asyncio
import datetime as dt
import json
import os
import sys
from unittest.mock import MagicMock

root, database = sys.argv[1:3]
sys.path.insert(0, os.path.join(root, "bot"))
for name in ("dotenv",):
    sys.modules.setdefault(name, MagicMock())
import aiomysql  # noqa: E402
from app.database import DatabaseManager as module  # noqa: E402

clock = {"now": None}


class Today(dt.date):
    @classmethod
    def today(cls):
        return cls.fromordinal(clock["now"].date().toordinal())  # what the UTC container says


module.date = Today
if hasattr(module.cycle_svc, "today_local"):
    real = module.cycle_svc.today_local
    module.cycle_svc.today_local = lambda now=None: real(now or clock["now"])
else:
    module.cycle_svc.date = Today


async def main():
    db = module.DatabaseManager(os.environ["SIM_DB_HOST"], "root", os.environ["SIM_DB_PASSWORD"], database)
    db.config["port"] = int(os.environ["SIM_DB_PORT"])
    print("ready", flush=True)
    for line in sys.stdin:
        ask = json.loads(line)
        clock["now"] = dt.datetime.fromisoformat(ask["now"].replace("Z", "+00:00"))
        out = await db.get_dynamic_financial_context(ask["user"], "current_month")
        print(json.dumps({"spent": out["total_spending"]}), flush=True)


asyncio.run(main())
