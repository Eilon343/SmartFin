/**
 * Runs the simulated accounts (world.js, worker.js) in a throwaway MySQL and reports every
 * figure that did not match the facts.
 *
 *   node tests/simulation/run.js                   12 accounts, this checkout
 *   node tests/simulation/run.js --seeds 1-40      which accounts
 *   node tests/simulation/run.js --root <dir>      another checkout, to compare versions
 *
 * Needs a MySQL 8 it may create databases in (root). It makes its own, named smartfin_sim_*,
 * and drops them. NEVER point it at the real server:
 *   docker run -d --rm --name smartfin_sim -e MYSQL_ROOT_PASSWORD=sim -p 127.0.0.1:3398:3306 mysql:8
 * SIM_PYTHON=<python with aiomysql> also checks the Telegram bot's totals.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const root = path.resolve(arg('root', path.join(__dirname, '../..')));
const [from, to] = arg('seeds', '1-12').split('-').map(Number);
const seeds = Array.from({ length: (to || from) - from + 1 }, (_, i) => from + i);
const env = { SIM_DB_HOST: '127.0.0.1', SIM_DB_PORT: '3398', SIM_DB_PASSWORD: 'sim', ...process.env };
const mysql = require(path.join(__dirname, '../../backend/node_modules/mysql2/promise'));

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

(async () => {
    const admin = await mysql.createConnection({ host: env.SIM_DB_HOST, port: env.SIM_DB_PORT, user: 'root', password: env.SIM_DB_PASSWORD, multipleStatements: true, allowPublicKeyRetrieval: true, charset: 'utf8mb4' });
    // Its data is thrown away, so nothing has to survive a crash.
    await admin.query('SET GLOBAL innodb_flush_log_at_trx_commit = 0; SET GLOBAL sync_binlog = 0; SET GLOBAL max_connections = 1000');
    const schema = fs.readFileSync(path.join(root, 'db/init.sql'), 'utf8')
        .replace(/^\s*(CREATE DATABASE|USE)\b[^;]*;/gim, '');
    const results = [];
    const queue = [...seeds];
    const one = async () => {
        while (queue.length) {
            const seed = queue.shift();
            const database = `smartfin_sim_${process.pid}_${seed}`;
            await (admin.lock = (admin.lock || Promise.resolve()).then(() => admin.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4; USE ${database}; ${schema}`)));
            await new Promise((done) => execFile(process.execPath, [path.join(__dirname, 'worker.js'), root, database, String(seed)],
                { env, maxBuffer: 1 << 28 }, (err, out, stderr) => {
                    if (stderr) process.stderr.write(stderr);
                    results.push(err ? { seed, failed: true } : JSON.parse(out.trim().split('\n').pop()));
                    done();
                }));
            if (!process.env.SIM_KEEP) await admin.query(`DROP DATABASE ${database}`);
        }
    };
    await Promise.all(Array.from({ length: Math.min(8, os.cpus().length) }, one));
    await admin.end();

    results.sort((a, b) => a.seed - b.seed);
    const ran = results.filter((r) => !r.failed);
    const wrong = ran.flatMap((r) => r.wrong.map((x) => ({ seed: r.seed, ...x })));
    const checks = ran.reduce((s, r) => s + r.checks, 0);
    console.log(`${ran.length} accounts, ${checks} figures compared with the facts, ${wrong.length} wrong`);
    const kinds = new Map();
    for (const x of wrong) kinds.set(x.what, [...(kinds.get(x.what) || []), x]);
    for (const [what, xs] of kinds) {
        const off = xs.map((x) => Math.abs(x.app - x.fact));
        console.log(`  ${what}: ${xs.length} wrong in ${new Set(xs.map((x) => x.seed)).size} accounts, median off by ${median(off).toFixed(2)}, most ${Math.max(...off).toFixed(2)}`);
        for (const x of xs.slice(0, Number(arg('show', 2)))) console.log(`      account ${x.seed}, ${x.day}: app ${x.app}, fact ${x.fact}`);
    }
    for (const [label, lo, hi] of [['first third', 0, 1 / 3], ['middle third', 1 / 3, 2 / 3], ['last third', 2 / 3, 1.01]]) {
        const es = ran.flatMap((r) => r.errors.filter((e) => e.share > lo && e.share <= hi).map((e) => Math.abs(e.error) / e.of));
        if (es.length) console.log(`  forecast in the ${label} of a cycle: typically off by ${(100 * median(es)).toFixed(1)}% of a salary (mean ${(100 * es.reduce((a, b) => a + b) / es.length).toFixed(1)}%)`);
    }
    const failed = results.filter((r) => r.failed).map((r) => r.seed);
    if (failed.length) console.log(`  did not finish: accounts ${failed.join(', ')}`);
    process.exit(wrong.length || failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
