/**
 * Copies Poll360's own tables (the `public` schema) from one database into an
 * empty one, structure and rows, and checks every table arrived whole.
 *
 *     SOURCE_DATABASE_URL=… TARGET_DATABASE_URL=… node scripts/copy-to-new-database.mjs
 *
 * ── WHY NOT JUST RUN migrate() ON THE NEW ONE ──────────────────────────────
 * lib/db.js's migrations bring an *existing* database up to date. They were
 * never replayed from nothing, and from nothing they fail: the oldest ones
 * were written for SQLite, and a later one adds a constraint the split
 * `results` table cannot hold. So the structure is read from the source, the
 * database the app already runs on, and rebuilt exactly. `_migrations` comes
 * with it, so migrate() on the new database afterwards finds everything done.
 *
 * ── WHAT IT DOES NOT DO ────────────────────────────────────────────────────
 * It only reads from the source and never writes to it. In the target it
 * stops before writing anything if `public` already holds a table. Other
 * schemas (Data Bank's `dumpsite` and `intake`, Agent360's) are not touched on
 * either side: they belong to other products.
 *
 * ── THE SPLIT `results` TABLE ──────────────────────────────────────────────
 * `results` is partitioned by race. The parent is created with its partition
 * key, each partition is attached with its bounds, and rows are inserted
 * through the parent so Postgres routes each one. Indexes and constraints a
 * partition inherits from the parent are not created twice.
 */
import { neon } from "@neondatabase/serverless";

const sourceUrl = process.env.SOURCE_DATABASE_URL?.trim();
const targetUrl = process.env.TARGET_DATABASE_URL?.trim();
if (!sourceUrl || !targetUrl) throw new Error("Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL");
const host = (url) => new URL(url).host.replace("-pooler", "");
if (host(sourceUrl) === host(targetUrl)) throw new Error("The source and the target are the same database");

const src = neon(sourceUrl);
const dst = neon(targetUrl);
const q = (name) => `"${name.replace(/"/g, '""')}"`;

/* A dropped connection is retried; an error from Postgres itself is not. */
async function retry(fn) {
  for (let n = 1; ; n += 1) {
    try {
      return await fn();
    } catch (error) {
      if (n >= 5 || /^[0-9A-Z]{5}$/.test(String(error.code ?? ""))) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800 * n));
    }
  }
}

console.log(`from ${host(sourceUrl)}\n  to ${host(targetUrl)}`);

const existing = await dst`
  SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`;
if (existing[0].n) {
  console.log(`Stopped, nothing written: the target already has ${existing[0].n} tables in public.`);
  process.exit(1);
}

const identity = await src`
  SELECT a.attrelid::regclass::text AS t FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND a.attidentity <> '' LIMIT 1`;
if (identity.length) throw new Error(`Identity columns are not handled (found on ${identity[0].t})`);

/* Every table in public: plain tables, split parents, and the splits. */
const tables = await src`
  SELECT c.oid::int AS oid, c.relname AS name, c.relkind AS kind, c.relispartition AS partition,
         CASE WHEN c.relkind = 'p' THEN pg_get_partkeydef(c.oid) END AS partkey,
         CASE WHEN c.relispartition THEN pg_get_expr(c.relpartbound, c.oid) END AS bound,
         (SELECT p.relname FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent
           WHERE i.inhrelid = c.oid) AS parent
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
   ORDER BY c.relispartition, c.relname`;
const roots = tables.filter((t) => !t.partition);
const splits = tables.filter((t) => t.partition);

const sequences = await src`
  SELECT sequencename AS name, data_type::text AS type, last_value
    FROM pg_sequences WHERE schemaname = 'public'`;
for (const s of sequences) await dst.query(`CREATE SEQUENCE IF NOT EXISTS public.${q(s.name)} AS ${s.type}`);

const links = [];
const indexes = [];

for (const t of roots) {
  t.columns = await src`
    SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull,
           a.attgenerated AS generated, pg_get_expr(d.adbin, d.adrelid) AS def
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = ${t.oid} AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`;
  const body = t.columns
    .map((c) =>
      c.generated === "s"
        ? `${q(c.name)} ${c.type} GENERATED ALWAYS AS (${c.def}) STORED`
        : `${q(c.name)} ${c.type}${c.def ? ` DEFAULT ${c.def}` : ""}${c.notnull ? " NOT NULL" : ""}`
    )
    .join(", ");
  await dst.query(`CREATE TABLE public.${q(t.name)} (${body})${t.partkey ? ` PARTITION BY ${t.partkey}` : ""}`);
}

for (const t of splits) {
  await dst.query(`CREATE TABLE public.${q(t.name)} PARTITION OF public.${q(t.parent)} ${t.bound}`);
}

for (const t of tables) {
  /* A split inherits its parent's constraints; only its own are created. */
  const constraints = await src`
    SELECT conname, contype, pg_get_constraintdef(oid) AS def
      FROM pg_constraint
     WHERE conrelid = ${t.oid} AND contype IN ('p', 'u', 'c', 'x', 'f')
       AND conparentid = 0 AND conislocal`;
  for (const c of constraints) {
    const statement = `ALTER TABLE public.${q(t.name)} ADD CONSTRAINT ${q(c.conname)} ${c.def}`;
    if (c.contype === "f") links.push(statement);
    else await dst.query(statement);
  }

  /* Indexes of its own: not backing a constraint, not inherited from the parent. */
  const own = await src`
    SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i
     WHERE i.indrelid = ${t.oid}
       AND i.indexrelid NOT IN (SELECT conindid FROM pg_constraint WHERE conrelid = ${t.oid})
       AND i.indexrelid NOT IN (SELECT inhrelid FROM pg_inherits)`;
  indexes.push(...own.map((i) => i.def));
}
console.log(`created ${roots.length} tables, ${splits.length} splits, ${sequences.length} sequences`);

/* Rows travel as jsonb, which carries bytea as hex and timestamps as text, so
   nothing is reinterpreted by the driver on the way through. Rows for a split
   table go in through its parent. */
for (const t of roots) {
  const names = t.columns.filter((c) => c.generated !== "s").map((c) => q(c.name)).join(", ");
  const size = ["media", "dumpsite_outbox"].includes(t.name) ? 10 : 500;
  for (let offset = 0; ; ) {
    const rows = await retry(() =>
      src.query(`SELECT to_jsonb(x) AS j FROM public.${q(t.name)} x ORDER BY ${t.kind === "p" ? "tableoid, ctid" : "ctid"} LIMIT ${size} OFFSET ${offset}`)
    );
    if (!rows.length) break;
    await retry(() =>
      dst.query(
        `INSERT INTO public.${q(t.name)} (${names})
         SELECT ${names} FROM jsonb_populate_recordset(NULL::public.${q(t.name)}, $1::jsonb)`,
        [JSON.stringify(rows.map((r) => r.j))]
      )
    );
    offset += rows.length;
  }
}

for (const def of indexes) await dst.query(def);
for (const statement of links) await dst.query(statement);
for (const s of sequences) {
  if (s.last_value !== null) await dst.query(`SELECT setval('public.${q(s.name)}', $1, true)`, [s.last_value]);
}
console.log(`${indexes.length} indexes, ${links.length} links, sequences carried over`);

const report = [];
for (const t of tables) {
  const [{ n: source }] = await src.query(`SELECT count(*)::int AS n FROM ONLY public.${q(t.name)}`);
  const [{ n: target }] = await dst.query(`SELECT count(*)::int AS n FROM ONLY public.${q(t.name)}`);
  report.push({ table: t.name, source, target, match: source === target });
}
console.table(report.filter((r) => r.source || r.target || !r.match));

const [size] = await dst`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`;
const ok = report.every((r) => r.match);
console.log(`The target is now ${size.s}. ${ok ? `Every one of ${report.length} tables matches.` : "SOME TABLES DO NOT MATCH — do not switch."}`);
process.exit(ok ? 0 : 1);
