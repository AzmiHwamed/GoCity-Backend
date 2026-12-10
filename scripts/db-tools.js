#!/usr/bin/env node
/**
 * Local database tools for GoCity (DEVELOPMENT ONLY). No build step, no extra dependency.
 *
 *   npm run db:backup                       mysqldump of the database into backups/<date-time>/gocity.sql (read-only)
 *   npm run db:reset                        asks you to type RESET, backs up, empties the user data, empties uploads
 *   npm run db:reset -- --yes               same without the prompt
 *   npm run db:reset -- --keep-uploads      keep the uploaded files
 *   npm run db:restore -- <backup folder>   puts a backup back (asks you to type RESTORE; --yes skips it)
 *   --allow-production (or ALLOW_DATA_RESET=true in .env)   also allow a non-local / NODE_ENV=production database
 *
 * The reset keeps the reference data and admin accounts (see scripts/reset-data.sql) and runs in one transaction,
 * so the backend can keep running. Database settings come from this
 * project's .env; the password goes through a temporary MySQL option file and is never printed. mysql / mysqldump
 * (or MariaDB's mariadb / mariadb-dump) are found on PATH or in the usual MySQL, MySQL Workbench, XAMPP, WAMP and Laragon folders.
 * Refuses to touch a database that is not on localhost / 127.0.0.1, or when NODE_ENV=production.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');

// DB_TOOLS_PROJECT: the backend folder, when this file runs from TravelerCore/scripts/apps/ (see run-all.js).
const PROJECT = process.env.DB_TOOLS_PROJECT ? path.resolve(process.env.DB_TOOLS_PROJECT) : path.resolve(__dirname, '..');

// ── This app's settings ─────────────────────────────────────────────────────
const APP = {
  key: 'gocity',
  label: 'GoCity',
  /** .env files read in order; later files win. */
  envFiles: [path.join(PROJECT, '.env')],
  /** Maps .env values to MySQL connection settings. */
  connection: (env) => ({ host: env.DB_HOST || 'localhost', port: env.DB_PORT || '3306', user: env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_DATABASE }),
  resetSql: path.join(__dirname, 'reset-data.sql'),
  uploads: [path.join(PROJECT, 'public', 'uploads')],
};
// ────────────────────────────────────────────────────────────────────────────

const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((arg) => arg.startsWith('--')));
const positional = rest.filter((arg) => !arg.startsWith('--'));

function readEnv() {
  const env = {};
  for (const file of APP.envFiles) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
      if (!match) continue;
      let value = match[2].trim();
      if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
      env[match[1]] = value;
    }
  }
  return env;
}

function findToolExact(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [exe], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim().split(/\r?\n/)[0];
  const roots = process.platform === 'win32'
    ? ['C:\\Program Files\\MySQL', 'C:\\Program Files (x86)\\MySQL', 'C:\\xampp\\mysql\\bin', 'C:\\wamp64\\bin\\mysql', 'C:\\wamp\\bin\\mysql', 'C:\\laragon\\bin\\mysql']
    : ['/usr/bin', '/usr/local/bin', '/usr/local/mysql/bin', '/opt/homebrew/bin', '/opt/lampp/bin'];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > (process.platform === 'win32' ? 4 : 0) || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.name.toLowerCase() === exe.toLowerCase()) found.push(full);
    }
  };
  roots.forEach((root) => walk(root, 0));
  // Prefer a MySQL Server install over Workbench's copy.
  found.sort((a, b) => Number(!/MySQL Server/i.test(a)) - Number(!/MySQL Server/i.test(b)));
  return found[0] || null;
}

/** mysql / mysqldump, or MariaDB's mariadb / mariadb-dump (same options) when that is what the server has. */
function findTool(name) {
  const mariadb = { mysql: 'mariadb', mysqldump: 'mariadb-dump' }[name];
  const tool = findToolExact(name) || (mariadb && findToolExact(mariadb));
  if (!tool) {
    throw new Error(`${name}${mariadb ? ` / ${mariadb}` : ''} not found. Linux: install the client that matches your server ` +
      '(sudo apt install mariadb-client for MariaDB, mysql-client for MySQL; never install mysql-client on a MariaDB server, apt will remove the server). Windows: MySQL Workbench, or add its folder to PATH.');
  }
  return tool;
}

function settings() {
  const env = readEnv();
  const cfg = APP.connection(env);
  if (!cfg.database || !cfg.user) throw new Error(`Database settings not found in ${APP.envFiles.map((f) => path.relative(PROJECT, f)).join(' / ')}`);
  return { env, cfg };
}

/**
 * Refuses a database that is not local, or NODE_ENV=production, unless .env has ALLOW_DATA_RESET=true or the
 * --allow-production flag is given (e.g. a test server). Then it only warns; the RESET / RESTORE prompt still applies.
 */
function assertLocal({ env, cfg }) {
  const problems = [];
  if (!['localhost', '127.0.0.1', '::1'].includes(String(cfg.host).toLowerCase())) problems.push(`the database host is "${cfg.host}" (not local)`);
  if ((env.NODE_ENV || '').toLowerCase() === 'production') problems.push('NODE_ENV=production in .env');
  if (!problems.length) return;
  const allowed = flags.has('--allow-production') || String(env.ALLOW_DATA_RESET || '').toLowerCase() === 'true';
  if (!allowed) {
    throw new Error(`Refusing: ${problems.join(' and ')}. If this server's data may really be wiped, set ALLOW_DATA_RESET=true in .env or add --allow-production.`);
  }
  console.warn(`WARNING: ${problems.join(' and ')}. Allowed by ${flags.has('--allow-production') ? '--allow-production' : 'ALLOW_DATA_RESET=true'}.`);
  console.warn(`         This works on database "${cfg.database}" on host ${cfg.host}.`);
}

/** Runs a MySQL tool with a temporary option file holding the credentials. */
function runMysql(tool, args, input, capture = false) {
  const { cfg } = settings();
  const optionFile = path.join(os.tmpdir(), `db-tools-${process.pid}-${Date.now()}.cnf`);
  const escaped = String(cfg.password ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  fs.writeFileSync(optionFile, `[client]\nhost=${cfg.host}\nport=${cfg.port}\nuser=${cfg.user}\npassword="${escaped}"\n`, { mode: 0o600 });
  try {
    return spawnSync(findTool(tool), [`--defaults-extra-file=${optionFile}`, ...args], { input, encoding: capture ? 'utf8' : undefined, stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'], maxBuffer: 1024 * 1024 * 512 });
  } finally {
    fs.rmSync(optionFile, { force: true });
  }
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); }));
}

function backup() {
  const { cfg } = settings();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(PROJECT, 'backups', stamp);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${APP.key}.sql`);
  console.log(`Backing up ${APP.label} (database "${cfg.database}")...`);
  const result = runMysql('mysqldump', ['--single-transaction', '--routines', '--triggers', '--no-tablespaces', '--default-character-set=utf8mb4', `--result-file=${file}`, cfg.database]);
  if (result.status !== 0) throw new Error(`mysqldump failed (exit code ${result.status})`);
  console.log(`  saved ${path.relative(PROJECT, file)} (${(fs.statSync(file).size / 1024).toFixed(1)} KB)`);
  return dir;
}

function emptyUploads() {
  for (const folder of APP.uploads) {
    if (!fs.existsSync(folder)) continue;
    let removed = 0;
    for (const entry of fs.readdirSync(folder)) {
      if (entry === '.gitkeep') continue;
      try {
        fs.rmSync(path.join(folder, entry), { recursive: true, force: true });
        removed++;
      } catch (error) {
        console.warn(`  skipped ${entry}: ${error.code || error.message} (file in use?)`);
      }
    }
    console.log(`  emptied ${path.relative(PROJECT, folder)} (${removed} item(s))`);
  }
}

async function reset() {
  const s = settings();
  assertLocal(s);
  if (!flags.has('--yes')) {
    console.log(`This empties all user data in ${APP.label} (database "${s.cfg.database}" on ${s.cfg.host})${flags.has('--keep-uploads') ? '' : ' and its uploaded files'}.`);
    console.log('Reference data and admin accounts are kept (see scripts/reset-data.sql). The backend can keep running.');
    if ((await ask('Type RESET to continue: ')) !== 'RESET') { console.log('Cancelled. Nothing was changed.'); process.exit(1); }
  }
  const dir = backup();
  console.log(`Clearing ${APP.label}...`);
  const listed = runMysql('mysql', ['-N', '-B', s.cfg.database, '-e', 'SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()'], undefined, true);
  if (listed.status !== 0) throw new Error('Could not list the tables. Nothing was cleared (the backup is kept).');
  const existing = new Set(listed.stdout.split(/\r?\n/).map((t) => t.trim().toLowerCase()).filter(Boolean));
  const sql = fs.readFileSync(APP.resetSql, 'utf8').split(/\r?\n/).filter((line) => {
    const match = /^(?:DELETE FROM|UPDATE) `([^`]+)`/.exec(line);
    return !match || existing.has(match[1].toLowerCase());
  }).join('\n');
  // One transaction without --force: any error stops mysql, the connection closes and everything is rolled back.
  const result = runMysql('mysql', ['--default-character-set=utf8mb4', s.cfg.database], sql);
  if (result.status !== 0) throw new Error(`Reset failed and was rolled back (mysql exit code ${result.status}). Nothing was cleared.`);
  if (!flags.has('--keep-uploads')) emptyUploads();
  console.log(`${APP.label} reset done. Undo the database part with: npm run db:restore -- "${path.relative(PROJECT, dir)}"`);
}

async function restore() {
  const s = settings();
  assertLocal(s);
  const folder = positional[0];
  if (!folder) throw new Error('Give the backup folder: npm run db:restore -- backups/<date-time>');
  const dump = path.join(path.resolve(PROJECT, folder), `${APP.key}.sql`);
  if (!fs.existsSync(dump)) throw new Error(`No ${APP.key}.sql in ${folder}`);
  if (!flags.has('--yes')) {
    console.log(`This replaces the data in ${APP.label} (database "${s.cfg.database}") with ${path.relative(PROJECT, dump)}. The backend can keep running; it may show errors for a few seconds.`);
    if ((await ask('Type RESTORE to continue: ')) !== 'RESTORE') { console.log('Cancelled. Nothing was changed.'); process.exit(1); }
  }
  console.log(`Restoring ${APP.label}...`);
  const result = runMysql('mysql', ['--default-character-set=utf8mb4', s.cfg.database, '-e', `source ${dump.replace(/\\/g, '/')}`]);
  if (result.status !== 0) throw new Error(`Restore failed (exit code ${result.status})`);
  console.log('Restore done.');
}

(async () => {
  if (command === 'backup') backup();
  else if (command === 'reset') await reset();
  else if (command === 'restore') await restore();
  else if (command === 'check') { const s = settings(); assertLocal(s); findTool('mysql'); findTool('mysqldump'); console.log(`${APP.label}: ready (database "${s.cfg.database}" on ${s.cfg.host}).`); }
  else { console.log('Usage: node scripts/db-tools.js <backup|reset|restore> [--yes] [--keep-uploads] [backup folder]'); process.exit(1); }
})().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
