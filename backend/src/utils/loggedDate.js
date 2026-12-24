const { todayISO, addDays } = require('../services/cycle');

/**
 * A hand-logged entry may be dated in the past ("I forgot yesterday's taxi"). Accepts a
 * YYYY-MM-DD that is a real calendar day, not after today in Israel and at most a year back.
 * Returns the date string, null when none was sent or it is today (meaning "now"), or false
 * when it is invalid.
 */
function loggedDate(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
    const today = todayISO();
    if (value > today || value < addDays(today, -366)) return false;
    return value === today ? null : value;
}

module.exports = { loggedDate };
