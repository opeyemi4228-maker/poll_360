import { randomUUID, createHash } from "node:crypto";

/* Sealing lives in its own module and knows nothing about storage, so importing
   it here creates no cycle. Used only by the WhatsApp tables, where the phone
   number and the message body are both sensitive at rest. */
import { blindIndex, seal, unseal } from "./crypto.js";
import { parseUnitCode } from "./units.js";
import { parties, others } from "./election2023.js";
import { isRace, RACE_IDS } from "./races.js";
import { PUBLIC_KINDS } from "./broadcast.js";
/* The narrowing that turns an account's ground into a WHERE clause. Pure
   string building, so it lives with the rest of the territory model where it
   can be tested without a database. See lib/territory.js. */
import { within, withinDeclared } from "./territory.js";
import { normalisePhone, phoneTail } from "./phone.js";
import { exec, prepare, sql } from "./sql.js";
import { at } from "./when.js";
/* Where a photograph's bytes are kept when this deployment has been given a
   second database. Only the bytes cross that line: the row, its id, its hash
   and everything the product queries stay here. See lib/second-database.js. */
import { keepMediaBytes, mediaBytes } from "./second-database.js";
import { boardKey, boardPrefix, cached, forget, invalidate } from "./cache.js";
/* The situation room's tables, kept beside the room and run from here. */
import { ROOM_MIGRATIONS } from "./room/schema.js";

/**
 * Storage.
 *
 * ── IT WAS SQLITE, AND THAT WAS ALWAYS GOING TO END ────────────────────────
 * A file-backed database is right on one machine and wrong the moment this is
 * deployed anywhere serverless, where the filesystem does not survive between
 * invocations. That is not a performance footnote: it means every result filed
 * since the last deploy is gone, silently, and the first anyone knows is when
 * a room asks why the board reset. So this now speaks Postgres, hosted on
 * Neon, over HTTP.
 *
 * ── WHY THE QUERIES DID NOT HAVE TO CHANGE ─────────────────────────────────
 * Because nothing outside this file has ever written SQL. Callers use `users`,
 * `results`, `whatsapp` and the rest, so moving engines was a rewrite of one
 * file against the same function signatures rather than a search through the
 * whole application. `lib/sql.js` keeps sqlite's `prepare(text).get(...)`
 * shape, so the WHERE clauses below are the ones that were tested against the
 * old engine, character for character.
 *
 * The one thing that could not be hidden is that Postgres is asynchronous.
 * Every accessor here returns a promise now, and every caller awaits it.
 * ───────────────────────────────────────────────────────────────────────────
 */

/* Server-only, enforced rather than documented. The `server-only` package does
   the same job, but this needs no dependency and, unlike that package, still
   works when the module is imported by a plain node script such as
   scripts/create-account.mjs. */
if (typeof window !== "undefined") {
  throw new Error(
    "lib/db.js is server-only. Importing it into a client component would ship the schema, " +
      "the queries and the database credentials to the browser."
  );
}

/**
 * Kept so the many `db.prepare(...)` call sites read as they always did.
 *
 * ── AND IT WAITS FOR THE SCHEMA ────────────────────────────────────────────
 * Under sqlite the migrations ran while the connection was being opened, so
 * by the time any query existed the tables did too. Postgres is reached over
 * the network and cannot be opened synchronously, so that guarantee had to be
 * rebuilt: every query awaits `ready` first. It resolves once per process and
 * costs nothing after that, and it means no caller anywhere has to remember to
 * migrate before it reads.
 *
 * Exported because one module that predates this file's "no SQL outside here"
 * rule still writes its own: `lib/watch.js`, whose join across users and
 * results belongs with the map it feeds. It goes through the same shim, so
 * there is one dialect, one place to change engines, and the same wait for
 * the schema.
 */
let ready = null;

/**
 * Whether the application may alter its own schema at boot.
 *
 * ── OFF IN PRODUCTION, ON BY DEFAULT EVERYWHERE ELSE ───────────────────────
 * Creating tables on first query is exactly right on a laptop: clone, set a
 * connection string, run it, and the schema is there. It is exactly wrong in
 * production, for three reasons.
 *
 * A serverless deployment is not one process. It is a new one per cold start,
 * each arriving at an empty module scope, each deciding it should check the
 * schema — so a deploy that lands during traffic has a dozen processes issuing
 * DDL at the same database at the same moment.
 *
 * Second, prisma/migrations owns this schema too. Two owners means Prisma reads
 * the columns this one added as drift and offers to reset the database, which
 * it did once during this work with 487 results in the table.
 *
 * Third, and simplest: a schema change should happen when somebody decides it
 * should, in a step that can be watched and rolled back — not as a side effect
 * of the first person to load a page after a deploy.
 *
 * So production applies migrations deliberately and this stays out of the way,
 * unless somebody knowingly sets POLL360_AUTO_MIGRATE=1.
 */
const AUTO_MIGRATE =
  process.env.NODE_ENV !== "production" || process.env.POLL360_AUTO_MIGRATE === "1";

function schemaReady() {
  if (!AUTO_MIGRATE) return Promise.resolve();
  if (!ready) ready = migrate();
  return ready;
}

export const db = {
  prepare(text) {
    const statement = prepare(text);
    return {
      async get(...args) {
        await schemaReady();
        return statement.get(...args);
      },
      async all(...args) {
        await schemaReady();
        return statement.all(...args);
      },
      async run(...args) {
        await schemaReady();
        return statement.run(...args);
      },
    };
  },
  async exec(text) {
    await schemaReady();
    return exec(text);
  },
};

export { sql };

/**
 * Migrations, in order, run once each.
 *
 * A numbered list rather than a folder of files: with three tables the whole
 * schema fits on a screen, and being able to read it top to bottom is worth
 * more than the ceremony.
 */
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS users (
     id            TEXT PRIMARY KEY,
     name          TEXT NOT NULL,
     email         TEXT UNIQUE,
     phone         TEXT UNIQUE,
     password_hash TEXT NOT NULL,
     role          TEXT NOT NULL DEFAULT 'VIEWER',
     scope         TEXT,
     disabled_at   TIMESTAMPTZ,
     last_login_at TIMESTAMPTZ,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  `CREATE TABLE IF NOT EXISTS sessions (
     id         TEXT PRIMARY KEY,
     user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TIMESTAMPTZ NOT NULL,
     user_agent TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)`,

  `CREATE TABLE IF NOT EXISTS access_requests (
     id           TEXT PRIMARY KEY,
     organisation TEXT NOT NULL,
     name         TEXT NOT NULL,
     email        TEXT NOT NULL,
     phone        TEXT,
     kind         TEXT NOT NULL,
     election     TEXT,
     units        INTEGER,
     message      TEXT,
     status       TEXT NOT NULL DEFAULT 'NEW',
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS access_requests_status ON access_requests(status, created_at)`,

  /* One row per booth per election. UNIQUE is the whole point: a booth reports
     once, and a correction updates this row rather than adding a second. */
  `CREATE TABLE IF NOT EXISTS results (
     id            TEXT PRIMARY KEY,
     unit_code     TEXT NOT NULL,
     state_code    TEXT NOT NULL,
     registered    INTEGER NOT NULL,
     accredited    INTEGER NOT NULL,
     rejected      INTEGER NOT NULL DEFAULT 0,
     votes         TEXT NOT NULL,
     inec_total    INTEGER,
     status        TEXT NOT NULL DEFAULT 'SUBMITTED',
     note          TEXT,
     lat           DOUBLE PRECISION,
     lon           DOUBLE PRECISION,
     accuracy      DOUBLE PRECISION,
     distance_m    DOUBLE PRECISION,
     submitted_by  TEXT NOT NULL REFERENCES users(id),
     submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
     verified_by   TEXT REFERENCES users(id),
     verified_at   TIMESTAMPTZ,
     UNIQUE (unit_code)
   )`,
  `CREATE INDEX IF NOT EXISTS results_state ON results(state_code, submitted_at)`,
  `CREATE INDEX IF NOT EXISTS results_status ON results(status)`,

  /* What is happening at the booth that is not a number. The narrative is
     sealed: it names people, and an incident log is the most sensitive thing
     this system holds. */
  `CREATE TABLE IF NOT EXISTS incidents (
     id            TEXT PRIMARY KEY,
     unit_code     TEXT NOT NULL,
     state_code    TEXT NOT NULL,
     kind          TEXT NOT NULL,
     severity      TEXT NOT NULL DEFAULT 'INFO',
     detail_sealed TEXT,
     status        TEXT NOT NULL DEFAULT 'OPEN',
     reported_by   TEXT NOT NULL REFERENCES users(id),
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS incidents_feed ON incidents(created_at)`,
  `CREATE INDEX IF NOT EXISTS incidents_state ON incidents(state_code)`,

  /* Every privileged action, appended and never updated. The point of an audit
     log is that it is boring until the night somebody disputes what happened. */
  `CREATE TABLE IF NOT EXISTS audit (
     id         TEXT PRIMARY KEY,
     actor_id   TEXT,
     actor_name TEXT,
     action     TEXT NOT NULL,
     subject    TEXT,
     meta       TEXT,
     ip         TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS audit_time ON audit(created_at)`,

  /* Agent payments were removed from the product: Poll360 moves no money and
     keeps no record of any. The table is left as it was so that nothing
     already stored is destroyed by a deploy; nothing reads or writes it. */
  `CREATE TABLE IF NOT EXISTS ledger (
     seq           BIGSERIAL PRIMARY KEY,
     id            TEXT NOT NULL UNIQUE,
     user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
     kind          TEXT NOT NULL,
     amount        INTEGER NOT NULL,
     reference     TEXT NOT NULL,
     note          TEXT,
     created_at    TIMESTAMPTZ NOT NULL,
     previous_hash TEXT NOT NULL,
     hash          TEXT NOT NULL,
     actor_id      TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, seq)`,

  /* Photographs attached to an incident.
     Bytes live in their own table so the incident row stays small enough to
     scan a whole evening's feed without dragging images through every query, the same reason result sheets are held apart from result rows. The hash is
     the version: it is the ETag, and it is the proof that the image served
     next year is the image filed tonight. */
  `CREATE TABLE IF NOT EXISTS media (
     id          TEXT PRIMARY KEY,
     incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
     mime        TEXT NOT NULL,
     bytes       BYTEA NOT NULL,
     width       INTEGER,
     height      INTEGER,
     hash        TEXT NOT NULL,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS media_incident ON media(incident_id)`,
  /* ── WHATSAPP ──────────────────────────────────────────────────────────────
     Agents file from the phone they already own, over the app they already
     use, on the data plan they already have. Three tables, because a chat
     system has three separate lifetimes: who is talking to us, what was said,
     and where a half-finished return has got to.

     Phone numbers are the most sensitive column in this database. In a
     Nigerian election a list of who is filing results from where is a list of
     people to go and find, so numbers are sealed at rest and carried
     alongside a blind index so a lookup by number never needs to decrypt the
     column. The last four digits are kept in clear, because a desk has to be
     able to recognise a caller without unsealing anything. */
  `CREATE TABLE IF NOT EXISTS wa_contacts (
     id            TEXT PRIMARY KEY,
     phone_sealed  TEXT NOT NULL,
     phone_index   TEXT NOT NULL UNIQUE,
     phone_tail    TEXT NOT NULL,
     display_name  TEXT,
     user_id       TEXT REFERENCES users(id),
     unit_code     TEXT,
     state_code    TEXT,
     status        TEXT NOT NULL DEFAULT 'UNVERIFIED',
     first_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_seen     TIMESTAMPTZ NOT NULL DEFAULT now(),
     message_count INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS wa_contacts_seen ON wa_contacts(last_seen DESC)`,

  /* Every message either way. Bodies are sealed: a booth reporting that armed
     men are at the gate is exactly the traffic that must not sit in clear in a
     backup. `wa_id` is the provider's own id, unique so a webhook redelivery
     writes nothing twice. */
  /* `seq` replaces sqlite's seq, which two queries used to break ties
     between messages written in the same second. Postgres has no such
     implicit column, and without one the ordering of a burst of traffic is
     whatever the planner feels like, which on a busy desk means the thread
     reads out of order. */
  `CREATE TABLE IF NOT EXISTS wa_messages (
     seq           BIGSERIAL,
     id            TEXT PRIMARY KEY,
     wa_id         TEXT UNIQUE,
     contact_id    TEXT NOT NULL REFERENCES wa_contacts(id),
     direction     TEXT NOT NULL,
     kind          TEXT NOT NULL DEFAULT 'text',
     body_sealed   TEXT,
     media_id      TEXT REFERENCES media(id),
     step          TEXT,
     status        TEXT NOT NULL DEFAULT 'RECEIVED',
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS wa_messages_thread ON wa_messages(contact_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS wa_messages_recent ON wa_messages(created_at DESC)`,

  /* A return being filled in over several messages. One open conversation per
     contact: a second one would let the same agent file twice down two paths
     and have both look complete. */
  `CREATE TABLE IF NOT EXISTS wa_sessions (
     contact_id    TEXT PRIMARY KEY REFERENCES wa_contacts(id),
     step          TEXT NOT NULL,
     draft         TEXT NOT NULL DEFAULT '{}',
     started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
     attempts      INTEGER NOT NULL DEFAULT 0
   )`,

  /* ── THE POLLING UNIT REGISTRY ─────────────────────────────────────────────
     Units register themselves as their returns arrive rather than being
     preloaded. 176,623 rows of mostly-empty scaffolding tells a room nothing;
     a registry that fills up as the night goes on tells it exactly how far the
     count has got, and every row in it is a place somebody has actually
     reported from.

     The hierarchy is not stored as a tree. It is derived from the unit code,
     which already carries it: SS-LL-WW-UUU is state, local government, ward,
     unit. Storing the parents separately would let the two disagree, and when
     they disagree the code is right, because it is what is printed on the
     sheet in the agent's hand. */
  `CREATE TABLE IF NOT EXISTS polling_units (
     code          TEXT PRIMARY KEY,
     state_code    TEXT NOT NULL,
     lga_code      TEXT NOT NULL,
     ward_code     TEXT NOT NULL,
     unit_no       TEXT NOT NULL,
     name          TEXT,
     ward_name     TEXT,
     lga_name      TEXT,
     state_name    TEXT,
     registered    INTEGER,
     rep_name      TEXT,
     lat           DOUBLE PRECISION,
     lon           DOUBLE PRECISION,
     source        TEXT NOT NULL DEFAULT 'WHATSAPP',
     first_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_seen     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS pu_state ON polling_units(state_code, lga_code, ward_code)`,

  /* Where a coordinator is, over time, not merely where they last were. A
     single current position answers "are they there"; the trail answers "did
     they arrive, when, and have they moved since", which is the question a
     watch officer actually has at 2am. */
  `CREATE TABLE IF NOT EXISTS wa_positions (
     seq           BIGSERIAL,
     id            TEXT PRIMARY KEY,
     contact_id    TEXT NOT NULL REFERENCES wa_contacts(id),
     unit_code     TEXT,
     lat           DOUBLE PRECISION NOT NULL,
     lon           DOUBLE PRECISION NOT NULL,
     accuracy      DOUBLE PRECISION,
     label         TEXT,
     distance_m    DOUBLE PRECISION,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS wa_positions_recent ON wa_positions(contact_id, created_at DESC)`,

  /* What the reader made of a photographed sheet, kept beside what the agent
     confirmed. Both are needed: the first is evidence about the machine, the
     second is the return. When they differ, that difference is the most
     interesting row in the database. */
  `CREATE TABLE IF NOT EXISTS sheet_reads (
     id            TEXT PRIMARY KEY,
     contact_id    TEXT REFERENCES wa_contacts(id),
     unit_code     TEXT,
     media_id      TEXT,
     raw_text      TEXT,
     parsed        TEXT,
     confidence    DOUBLE PRECISION,
     accepted      INTEGER NOT NULL DEFAULT 0,
     corrected     TEXT,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS sheet_reads_recent ON sheet_reads(created_at DESC)`,

  /* ── WHAT A READING NOW HAS TO SAY ABOUT ITSELF ──────────────────────────
     The table was written when there was one reader and one way in: an
     optical reader, reached from WhatsApp. There are now three readers of
     very different quality and two ways in, and a row that does not say which
     produced it cannot answer the only question worth asking of this table —
     whether the reader is getting better. Added rather than defaulted into
     the CREATE above, because the table already exists everywhere. */
  /* ── THE COLUMN THIS TABLE WAS MISSING ───────────────────────────────────
     Every operational table in this product carries the project its rows
     belong to. This one did not — the Prisma model declared `election_id`
     with a default and the raw writer here never set it, so every reading
     taken since projects existed landed in the 2023 project no matter which
     one was actually running. Nothing was lost, but nothing was findable
     either: a rehearsal read a sheet and its own dashboard stayed empty,
     because the row was filed against a different election.

     Existing rows are backfilled to 2023, which is where they have been all
     along and is the only honest thing to say about them. */
  `ALTER TABLE sheet_reads ADD COLUMN IF NOT EXISTS election_id TEXT`,
  `UPDATE sheet_reads SET election_id = 'elec_2023_presidential' WHERE election_id IS NULL`,
  `CREATE INDEX IF NOT EXISTS sheet_reads_by_election ON sheet_reads(election_id, created_at DESC)`,
  `ALTER TABLE sheet_reads ADD COLUMN IF NOT EXISTS reader TEXT`,
  `ALTER TABLE sheet_reads ADD COLUMN IF NOT EXISTS user_id TEXT`,
  `ALTER TABLE sheet_reads ADD COLUMN IF NOT EXISTS race TEXT`,
  `ALTER TABLE sheet_reads ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'WHATSAPP'`,
  `CREATE INDEX IF NOT EXISTS sheet_reads_unit ON sheet_reads(election_id, unit_code)`,

  /* How a return reached us, so the results board can say so. */
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'APP'`,
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS rep_name TEXT`,

  /* ── ELECTIONS, WHICH THIS CODE DID NOT MODEL AND SHOULD HAVE ─────────────
     The database was already carrying an `elections` table and a NOT NULL
     `election_id` on every return, from an earlier pass at the schema. It is
     the better shape: a product that can only ever hold one election is a
     product that has to be wiped to run a second, and a governorship race the
     week after a presidential one is the ordinary case, not the exotic one.

     Rather than strip it out to match code that had not caught up, the column
     is given a default. Existing queries carry on saying nothing about which
     election they mean and land on the current one, and the day this grows a
     real election switcher, the storage is already waiting for it. */
  `CREATE TABLE IF NOT EXISTS elections (
     id         TEXT PRIMARY KEY,
     title      TEXT NOT NULL,
     slug       TEXT NOT NULL UNIQUE,
     kind       TEXT NOT NULL,
     votes_on   TIMESTAMPTZ,
     status     TEXT NOT NULL DEFAULT 'OPEN',
     is_demo    BOOLEAN NOT NULL DEFAULT false,
     note       TEXT,
     created_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     closed_at  TIMESTAMPTZ
   )`,
  `INSERT INTO elections (id, title, slug, kind, votes_on, status, is_demo)
   VALUES ('elec_2023_presidential', '2023 Presidential Election', '2023-presidential',
           'PRESIDENTIAL', '2023-02-25T00:00:00.000Z', 'CLOSED', true)
   ON CONFLICT (id) DO NOTHING`,
  /* Which states an election actually covers.
     ── A GOVERNORSHIP IS NOT A FEDERATION ────────────────────────────────
     Every project drew the whole country, so an Ekiti governorship showed 36
     states it has no candidates in, all of them grey and all of them wrong:
     grey means "nobody has reported yet", and nobody is ever going to report
     from Kano in an Ekiti election. Empty is not the same as not applicable,
     and a map that cannot tell them apart is lying quietly.

     A comma-separated list of state codes, or NULL for a national contest.
     Text rather than a join table because it is read on every page load,
     never queried across, and never more than 37 short codes. */
  `ALTER TABLE elections ADD COLUMN IF NOT EXISTS scope_states TEXT`,
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS election_id TEXT`,
  `ALTER TABLE results ALTER COLUMN election_id SET DEFAULT 'elec_2023_presidential'`,
  `UPDATE results SET election_id = 'elec_2023_presidential' WHERE election_id IS NULL`,
  `ALTER TABLE incidents ADD COLUMN IF NOT EXISTS election_id TEXT`,
  `ALTER TABLE incidents ALTER COLUMN election_id SET DEFAULT 'elec_2023_presidential'`,
  `UPDATE incidents SET election_id = 'elec_2023_presidential' WHERE election_id IS NULL`,

  /* ══════════════════════════════════════════════════════════════════════════
     APPEND ONLY, BELOW THIS LINE AND ABOVE THE CLOSING BRACKET.

     These are keyed by their position in this array. Inserting a statement in
     the middle renumbers every statement after it, so migrations that have
     already run get marked as pending and, worse, statements that have never
     run inherit an index that is already recorded as done and are skipped
     forever. That is not hypothetical: the two ALTERs below were first written
     in the middle of this list, and the column they add existed in the schema
     everybody read and in no database anybody ran.
     ══════════════════════════════════════════════════════════════════════════ */

  /* Two queries order by `seq` to break ties between rows written in the same
     second. It was originally added to the CREATE TABLE, which does nothing
     when the table is already there. A column is added with ALTER, or it is
     not added. */
  `ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS seq BIGSERIAL`,
  `ALTER TABLE wa_positions ADD COLUMN IF NOT EXISTS seq BIGSERIAL`,

  /* ── A BOOTH REPORTS ONCE ─────────────────────────────────────────────────
     The whole design says a correction updates a unit's row rather than adding
     a second one, and the original CREATE TABLE said UNIQUE (unit_code) to
     enforce it. That table already existed when this schema first ran, so the
     constraint was never created, and for a while nothing stopped two agents
     filing the same booth and the national total quietly counting it twice.

     Scoped by election rather than by unit alone, because the same polling
     unit reports in the governorship race the week after the presidential
     one, and those are two legitimate rows. */
  `CREATE UNIQUE INDEX IF NOT EXISTS results_one_per_unit ON results(election_id, unit_code)`,

  /* ── WHAT THE COMMISSION SAID, KEPT APART FROM WHAT WE COUNTED ────────────
     `results.inec_total` has been on the results table since the beginning and
     holds a single integer. One integer cannot say which party's figure moved,
     and it cannot hold a ward figure at all — but collation announces wards
     hours before any unit sheet is published, and a ward is where a count is
     actually altered.

     So declared figures get their own table, one row per place per election,
     carrying the level they were announced at. Nothing in here is ever written
     into a result and no result is ever written into here: two independently
     sourced numbers for the same booths is the whole product, and a schema
     that let one correct the other would quietly destroy it. `inec_total` is
     left exactly where it is — the seeder writes it and dropping a column is
     how a migration loses data nobody knew was being read. */
  `CREATE TABLE IF NOT EXISTS declared (
     id           TEXT PRIMARY KEY,
     election_id  TEXT NOT NULL,
     level        TEXT NOT NULL,
     place_key    TEXT NOT NULL,
     state_code   TEXT,
     /* How many polling units this place contains, where the sheet said so.
        Null means nobody told us, and the comparison stays partial rather
        than assuming complete coverage — see lib/divergence.js. */
     units        INTEGER,
     registered   INTEGER,
     accredited   INTEGER,
     rejected     INTEGER,
     votes        TEXT NOT NULL,
     stated_total INTEGER,
     total        INTEGER NOT NULL,
     source       TEXT NOT NULL DEFAULT 'UPLOAD',
     note         TEXT,
     entered_by   TEXT REFERENCES users(id),
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  /* A place is declared once per election. A correction updates that row, the
     same rule the results table already lives by, and for the same reason: two
     rows for one ward is a total counted twice. */
  `CREATE UNIQUE INDEX IF NOT EXISTS declared_one_per_place ON declared(election_id, level, place_key)`,
  `CREATE INDEX IF NOT EXISTS declared_by_state ON declared(election_id, state_code)`,

  /* ── WHERE DECLARED FIGURES ARE FETCHED FROM, WHEN THEY ARE FETCHED ───────
     One address per contest: a published sheet somebody at collation keeps up
     to date, read again every few minutes. The fingerprint of what was last
     read is kept so an unchanged sheet is not saved again, and what the last
     reading said is kept so the screen can report it without asking twice. */
  `CREATE TABLE IF NOT EXISTS declared_sources (
     election_id  TEXT NOT NULL,
     race         TEXT NOT NULL,
     address      TEXT NOT NULL,
     added_by     TEXT REFERENCES users(id),
     added_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
     checked_at   TIMESTAMPTZ,
     changed_at   TIMESTAMPTZ,
     fingerprint  TEXT,
     places       INTEGER,
     said         TEXT,
     PRIMARY KEY (election_id, race)
   )`,

  /* ── DID THE PICTURE AGREE WITH THE FIGURES? ──────────────────────────────
     Null means no sheet was compared, which is not the same as a sheet that
     agreed and must never look like one. Anything else is the JSON record
     from lib/sheet-match.js: which fields were checked, and which differed.

     Kept on the return rather than only on sheet_reads because the question
     "is this figure corroborated by its own photograph" is asked of a return,
     by somebody looking at a return, and a join to answer it is a join
     somebody will forget. */
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS sheet_match TEXT`,

  /* ── AND THE LESSON ABOVE, LEARNED AGAIN, IMMEDIATELY ────────────────────
     `units` was added to the CREATE TABLE a few statements up after that
     statement had already run once. Editing it gave it a new hash, so it ran
     again — and `CREATE TABLE IF NOT EXISTS` against a table that already
     exists does nothing at all. The column was in the schema everybody read
     and in no database anybody ran, which is word for word the failure this
     file warns about a hundred lines above, and it took about ten minutes to
     reproduce it.

     A column is added with ALTER, or it is not added. It stays in the CREATE
     TABLE as well, so a fresh database gets it in one step. */
  `ALTER TABLE declared ADD COLUMN IF NOT EXISTS units INTEGER`,

  /* ── ONE BOOTH, ONE EVENING, SEVERAL CONTESTS ────────────────────────────
     A voter at a polling unit is handed more than one ballot paper. The
     presidential figures from booth 25/07/04/019 and the senate figures from
     the same booth are two returns about two different contests, and the
     table had nowhere to say which was which — so the second one filed would
     have overwritten the first through the unique index below, silently, and
     the only symptom would have been a count that was missing a race.

     Existing rows are presidential because that is the only contest anything
     has ever been filed for. The default says so rather than leaving the
     column null and making every reader decide what null means. */
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS race TEXT NOT NULL DEFAULT 'PRESIDENTIAL'`,

  /* Rows that predate the column belong to whatever their project is about.
     Written as a join rather than a blanket update: the off-cycle
     governorship project's returns are governorship returns, and marking
     them presidential would have put them in a contest that was not held.

     Safe to run twice — it only ever moves a row from the column default to
     its own project's kind, and running it again finds nothing to move. */
  `UPDATE results SET race = elections.kind
     FROM elections
    WHERE elections.id = results.election_id
      AND results.race = 'PRESIDENTIAL'
      AND elections.kind <> 'PRESIDENTIAL'
      /* Only a kind that is a real position may be copied onto a row. A
         project created as "OTHER" or "ASSEMBLY" — both of which the switcher
         offered before it read its list from lib/races.js — would otherwise
         put a value into this column that every accessor rejects, and the
         rows would become unreadable rather than merely mislabelled. */
      AND elections.kind IN ('GOVERNORSHIP', 'SENATE', 'REPRESENTATIVES', 'LGA')`,

  /* The old index is (election_id, unit_code) and has to go, or a booth can
     still only report once per project however many ballots it counted.
     Dropped and rebuilt with the position in it, in that order, because
     Postgres will not let the narrower one linger while the wider one is
     created. */
  `DROP INDEX IF EXISTS results_one_per_unit`,

  /* ── AND THE SAME RULE AGAIN, UNDER PRISMA'S NAME FOR IT ─────────────────
     This schema has two owners: the statements in this file and
     prisma/migrations. Both had created the one-return-per-booth rule, under
     different names — `results_one_per_unit` here and
     `results_election_id_unit_code_key` there — and dropping only the one this
     file knew about left the other standing. The symptom was precise and
     baffling: the presidential return filed, the governorship return from the
     same booth was rejected by a constraint that appears nowhere in this file.

     Prisma declares it as a UNIQUE constraint rather than a bare index, so it
     has to come off with ALTER TABLE; DROP INDEX cannot touch a constraint.
     Guarded, because a database built only from this file never had it. */
  `ALTER TABLE results DROP CONSTRAINT IF EXISTS results_election_id_unit_code_key`,
  `DROP INDEX IF EXISTS results_election_id_unit_code_key`,
  `CREATE UNIQUE INDEX IF NOT EXISTS results_one_per_unit_race
     ON results(election_id, race, unit_code)`,
  `CREATE INDEX IF NOT EXISTS results_by_race ON results(election_id, race, submitted_at)`,

  /* ── AN ACCOUNT THAT EXISTS AND MAY NOT YET COUNT ────────────────────────
     Coordinators sign themselves up, and an administrator approves them
     before anything they file enters the count. That is three states, not
     two, and `disabled_at` could only express one of them: an account that
     was never approved and an account that was approved and later shut off
     are different facts, and only one of them belongs in an approval queue.

     The column defaults to ACTIVE, so every account that already exists —
     issued by an administrator, which was the only way in until now — stays
     exactly as it was without a backfill that could sweep a pending signup
     into approval by accident. */
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_by TEXT`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS users_pending ON users(status, created_at)`,

  /* ══ WHAT DID NOT REACH THE HUB ══════════════════════════════════════════
     Every registration, sheet and figure this product takes in is also sent
     to Data Bank, which is where the evidence is sealed and chained for the
     eighteen months between a polling day and a tribunal — see
     lib/databank.js.

     That send is deliberately never on the path between an agent and a saved
     return: a hub having a bad night must not become a polling unit that
     could not file. Fire-and-forget is only honest if the forgetting is
     written down, though, so anything that does not land is kept here with
     the reason and can be sent again.

     A hub that quietly missed four thousand returns on the one night that
     mattered is worse than no hub, and this table is the whole difference. */
  /* ── A PHOTOGRAPH THAT BELONGS TO A PERSON, NOT AN EVENT ─────────────────
     `media` was built for incident photographs and keyed to one. An agent's
     own photograph is the same kind of object — bytes this server re-encoded,
     hashed, small — and putting it in a second table would mean two places to
     look, two size limits, two sniffing routines and two chances to store
     whatever a browser sent.

     So the incident becomes optional and a coordinator becomes possible. Every
     row still belongs to exactly one of the two; nothing enforces that in the
     schema because a CHECK constraint added to a live table with rows in it is
     a migration that can fail at three in the morning, and the two writers are
     four lines apart in this file. */
  `ALTER TABLE media ALTER COLUMN incident_id DROP NOT NULL`,
  `ALTER TABLE media ADD COLUMN IF NOT EXISTS coordinator_id TEXT`,
  `CREATE INDEX IF NOT EXISTS media_coordinator ON media(coordinator_id)`,

  `CREATE TABLE IF NOT EXISTS dumpsite_outbox (
     id           BIGSERIAL PRIMARY KEY,
     kind         TEXT NOT NULL,
     /* Our own id for the thing. Data Bank dedupes on it, so a replay can
        never create a second copy of a return. */
     external_id  TEXT,
     body         TEXT NOT NULL,
     why          TEXT,
     tries        INTEGER NOT NULL DEFAULT 0,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     delivered_at TIMESTAMPTZ
   )`,
  /* The replay reads exactly this: what is still owed, oldest first. */
  `CREATE INDEX IF NOT EXISTS dumpsite_outbox_pending
     ON dumpsite_outbox(created_at) WHERE delivered_at IS NULL`,

  /* ══ A SEPARATE POPULATION, WITH ITS OWN FRONT DOOR ═══════════════════════
     Polling unit coordinators are not staff. There are four thousand of them
     to a newsroom's four, they are recruited in the fortnight before polling
     day, they sign themselves up, and an administrator lets them in. Holding
     them in `users` beside the administrator, the broadcast desk and the
     situation room meant one table where a mistake on the coordinator path
     could reach a staff account, and one sign-in page trying to speak to both
     audiences at once and serving neither well.

     So they get their own table, their own sessions and their own cookie.
     Nothing here can open a Poll360 room and no Poll360 account can sign in
     there: two systems that meet in exactly one place, the bridge column on
     `results` below.

     ── WHAT THIS COSTS, SAID PLAINLY ────────────────────────────────────────
     Two of everything: two password stores, two session tables, two sweepers,
     two guards. That duplication is the real risk of this design — a fix made
     on one side and forgotten on the other — so every function with a twin in
     lib/session.js names its twin in its own comment. */
  `CREATE TABLE IF NOT EXISTS coordinators (
     id            TEXT PRIMARY KEY,
     name          TEXT NOT NULL,
     email         TEXT UNIQUE,
     phone         TEXT UNIQUE,
     password_hash TEXT NOT NULL,
     unit_code     TEXT,
     state_code    TEXT,
     status        TEXT NOT NULL DEFAULT 'PENDING',
     note          TEXT,
     approved_by   TEXT REFERENCES users(id),
     approved_at   TIMESTAMPTZ,
     disabled_at   TIMESTAMPTZ,
     last_login_at TIMESTAMPTZ,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  /* ── THE CODE AN AGENT SIGNS IN WITH, AND THEIR PHOTOGRAPH ───────────────
     Two things the sign-up form now produces.

     `code_hash` is a credential and is stored the way a password is: hashed,
     never recoverable, shown to the agent exactly once. The plain code is
     never written anywhere, so an administrator who is asked for a forgotten
     one issues a new one rather than reading out the old — which is the right
     answer anyway, because a code somebody has lost is a code somebody may
     have lost to a person rather than to memory.

     `code_hint` is the last two symbols and nothing else. It exists so a desk
     taking a telephone call can say "the one ending QX" and be understood,
     which is not a security question: two symbols out of six leaves the
     credential a billion wide, and the alternative is a desk that cannot tell
     two codes apart at all.

     The photograph is small, re-encoded by this server, and lives in `media`
     beside the incident photographs — see the note over `coordinator_id`
     there. What is here is only the pointer.

     Nullable, every one of them: forty thousand accounts exist that were
     created before any of this, and a column that forced a value would have
     had to invent one for each. */
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS code_hash TEXT`,
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS code_hint TEXT`,
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS code_issued_at TIMESTAMPTZ`,
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS photo_id TEXT`,

  /* ── THE AGENT'S OWN WORDS FOR THEIR WARD AND BOOTH ──────────────────────
     Added after the sign-up form started asking for them. Nobody here holds
     INEC's ward or polling unit names — there are roughly 8,800 and 176,000 of
     them and this repository ships a list of neither — so these are a claim
     typed by the applicant and are stored as one. They exist for exactly one
     reader: the administrator holding the appointment list, for whom "Ward 06,
     Ekpoma II, Model Primary School" is checkable and "06" is not.

     Nullable, and they stay null for everybody who signed up before the form
     asked. Nothing derives a place from them and nothing joins on them; the
     unit code remains the only address in this system. */
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS ward_name TEXT`,
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS unit_name TEXT`,

  /* The queue reads oldest-first on every load of the approvals page and the
     roster filters by status. Both are this index. */
  `CREATE INDEX IF NOT EXISTS coordinators_status ON coordinators(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS coordinators_unit ON coordinators(unit_code)`,

  /* Their own sessions, on their own cookie. The token is stored hashed for
     the same reason it is in `sessions`: a leaked backup then carries no
     usable credentials. */
  `CREATE TABLE IF NOT EXISTS coordinator_sessions (
     id             TEXT PRIMARY KEY,
     coordinator_id TEXT NOT NULL REFERENCES coordinators(id) ON DELETE CASCADE,
     expires_at     TIMESTAMPTZ NOT NULL,
     user_agent     TEXT,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS coordinator_sessions_owner ON coordinator_sessions(coordinator_id)`,
  `CREATE INDEX IF NOT EXISTS coordinator_sessions_expiry ON coordinator_sessions(expires_at)`,

  /* ── THE AGENT'S ID ON DATA BANK'S LIST ──────────────────────────────────
     The agent list is Data Bank's. An agent who signs in with a code it
     confirms is kept in `coordinators` as the row their session and their
     filed results hang off, and this is the link back to who they are on the
     list. Unique, so one agent on the list is one author here. Null for rows
     from before the list moved. */
  `ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS databank_agent_id TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS coordinators_databank_agent
     ON coordinators(databank_agent_id) WHERE databank_agent_id IS NOT NULL`,

  /* ══ THE BRIDGE, AND WHY IT IS A SECOND COLUMN, NOT A REPLACEMENT ═════════
     `results.submitted_by` is NOT NULL and references users(id). Hundreds of
     rows already point through it, and the ledger and the audit trail read it.
     Repointing that column at a table those rows have no entry in is a
     migration that loses the authorship of every return ever filed.

     So a filing carries one of two authors and never both: a staff account in
     `submitted_by`, or a coordinator in `coordinator_id`. Existing rows keep
     the first and are not touched. The check below is what stops the pair
     drifting into a row claiming two authors or none — a result nobody filed
     is not a result, and one filed by two people is a bug that would surface
     for the first time in a tribunal. */
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS coordinator_id TEXT REFERENCES coordinators(id)`,
  `ALTER TABLE results ALTER COLUMN submitted_by DROP NOT NULL`,
  `CREATE INDEX IF NOT EXISTS results_coordinator ON results(coordinator_id)`,
  `ALTER TABLE results DROP CONSTRAINT IF EXISTS results_one_author`,
  `ALTER TABLE results ADD CONSTRAINT results_one_author
     CHECK ((submitted_by IS NULL) <> (coordinator_id IS NULL))`,

  /* Incidents come from the same people and need the same bridge. */
  `ALTER TABLE incidents ADD COLUMN IF NOT EXISTS coordinator_id TEXT REFERENCES coordinators(id)`,
  `ALTER TABLE incidents ALTER COLUMN reported_by DROP NOT NULL`,

  /* ── TWO NAMES FOR ONE BALLOT PAPER ──────────────────────────────────────
     The project switcher offered HOUSE and LOCAL; lib/races.js calls the same
     two contests REPRESENTATIVES and LGA. A project created under the old
     names would be opened by a reader that has never heard of its kind, and
     the backfills above copy a project's kind onto its rows — so the old names
     could reach the `race` column, where every accessor would then reject
     them. Both lists are read from lib/races.js now; these are the projects
     created before they were.

     Safe to run twice: the second pass finds nothing left to rename. */
  `UPDATE elections SET kind = 'REPRESENTATIVES' WHERE kind = 'HOUSE'`,
  `UPDATE elections SET kind = 'LGA' WHERE kind = 'LOCAL'`,

  /* ── AND THE DECLARED FIGURES ARE PER CONTEST TOO ────────────────────────
     The whole point of this table is to be the thing our count is held
     against, and holding a presidential count against a governorship
     declaration compares two different elections and calls the difference a
     divergence. A ward announces a figure for each contest on the ballot, and
     those are separate announcements about separate counts.

     The default matches the results table's, and for the same reason: every
     row that predates the column belongs to whatever its project is about. */
  `ALTER TABLE declared ADD COLUMN IF NOT EXISTS race TEXT NOT NULL DEFAULT 'PRESIDENTIAL'`,

  `UPDATE declared SET race = elections.kind
     FROM elections
    WHERE elections.id = declared.election_id
      AND declared.race = 'PRESIDENTIAL'
      AND elections.kind <> 'PRESIDENTIAL'
      /* Guarded exactly as the results backfill above, and for the same
         reason: a kind that is not a position must never reach this column. */
      AND elections.kind IN ('GOVERNORSHIP', 'SENATE', 'REPRESENTATIVES', 'LGA')`,

  /* One place is declared once per contest, not once ever. Dropped and rebuilt
     in that order, and any constraint Prisma created under its own name goes
     with it — the results table taught that lesson at some cost: a rule this
     file thought it had removed was still being enforced under a name that
     appears nowhere in it. */
  `DROP INDEX IF EXISTS declared_one_per_place`,
  `ALTER TABLE declared DROP CONSTRAINT IF EXISTS declared_election_id_level_place_key_key`,
  `DROP INDEX IF EXISTS declared_election_id_level_place_key_key`,
  `CREATE UNIQUE INDEX IF NOT EXISTS declared_one_per_place_race
     ON declared(election_id, race, level, place_key)`,

  /* ── AND IT CAME BACK ────────────────────────────────────────────────────
     The drop above ran, was recorded, and the index was there again. This
     runner is hash-gated: a statement that has been applied is never applied
     twice, which is right for a migration and wrong for a rule that something
     else can re-create. And something else did — prisma/migrations carries a
     CREATE for it from the same week, and whichever system runs last wins.

     The cost was invisible until a project tried to hold two contests at one
     place, which is the ordinary case: a ward announces a presidential figure
     and a governorship figure on the same evening, and they are two
     announcements about two separate counts. Under the old index the second
     one is refused outright, so a room can hold the declared figures for
     exactly one of the day's contests and no more.

     ── AND WHY THIS IS NOT ANOTHER `DROP INDEX IF EXISTS` ─────────────────
     Because the gate hashes the statement text, and the identical drop is
     already in the ledger — so a second copy of it is skipped, which is
     exactly what happened on the first attempt at this fix. It ran, changed
     nothing, and was recorded as done.

     So the drop is written the way it should have been written the first
     time: by shape rather than by name. Anything enforcing uniqueness on
     (election_id, level, place_key) is the old single-contest rule whatever
     it is called, and the race-aware index is left alone by name. A future
     Prisma migration that re-creates it under a third name is caught by this
     without anybody having to notice. */
  `DO $$
     DECLARE stale text;
     BEGIN
       FOR stale IN
         SELECT c.relname
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
           JOIN pg_class t ON t.oid = i.indrelid
          WHERE t.relname = 'declared'
            AND i.indisunique
            AND c.relname <> 'declared_one_per_place_race'
            AND c.relname <> 'declared_pkey'
            AND (
              SELECT array_agg(a.attname::text ORDER BY a.attname::text)
                FROM unnest(i.indkey) AS k(attnum)
                JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
            ) = ARRAY['election_id', 'level', 'place_key']
       LOOP
         EXECUTE format('ALTER TABLE declared DROP CONSTRAINT IF EXISTS %I', stale);
         EXECUTE format('DROP INDEX IF EXISTS %I', stale);
       END LOOP;
     END $$`,

  /* ── WHICH CONTEST, AND OVER WHAT GROUND ─────────────────────────────────
     An account used to carry a room and, for a coordinator, a booth. It did
     not carry the thing every room actually asked for first: which of the
     day's six contests they are covering and how much of Nigeria.

     Two columns, both nullable, both written the way lib/territory.js writes
     them — "NATION", "STATE:24", "SENATORIAL:18/kaduna-central",
     "FEDERAL:24/surulere-i", "LGA:24/13".

     ── AND WHY NULL IS THE FEDERATION AND NOT NOTHING ────────────────────
     Every account issued before today has null here, including the
     administrator's. Reading that as "sees nothing" would empty every
     existing room the moment this migration ran — a silent outage wearing the
     costume of a safe default. It reads as the whole federation, in one
     place, in lib/territory.js.

     A territory is deliberately not `scope`. That column is a coordinator's
     own polling unit, it means one booth, and overloading it would make "what
     does scope mean" a question with two answers depending on the role. */
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS race TEXT`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS territory TEXT`,

  /* The same two on the request, because the answer to "what are you asking
     for" has to survive from the front door to the approval screen. The free
     text `election` column stays exactly as it is: it is what somebody typed
     about their night, and these are what they chose. */
  `ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS race TEXT`,
  `ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS territory TEXT`,
  /* Which account the request became, so the queue stops offering to approve
     somebody twice and an administrator can see what was issued. */
  `ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS issued_user_id TEXT REFERENCES users(id)`,

  /* ── EVERYTHING THE BROADCAST DESK PRODUCES, IN ONE TABLE ────────────────
     A ticker, a lower third, a breaking banner, a full-frame graphic, a map,
     a social post, a scheduled programme, a viral claim being checked, and a
     clearance saying a place's figures may be read out. Nine kinds of thing,
     one table, because they are nine kinds of thing that all do exactly the
     same journey: somebody drafts it, somebody else clears it, it goes out,
     it comes off.

     Nine tables would have meant nine approval queues, nine audit shapes and
     nine places to forget the rule that the person who wrote a thing may not
     be the person who clears it. The kind is a column, the journey is the
     table, and the one surface that has to show a producer everything waiting
     on them is a single SELECT.

     `payload` is JSON and is deliberately not a set of columns: what a ticker
     needs and what a map needs have almost nothing in common, and a table
     with the union of both is a table where two-thirds of every row is null.
     Nothing queries inside it — every field this product filters, sorts or
     enforces on is a real column above it. */
  `CREATE TABLE IF NOT EXISTS broadcast_items (
     id            TEXT PRIMARY KEY,
     election_id   TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
     kind          TEXT NOT NULL,
     state         TEXT NOT NULL DEFAULT 'DRAFT',
     race          TEXT,
     scope         TEXT,
     title         TEXT NOT NULL,
     body          TEXT,
     payload       TEXT,
     platforms     TEXT,
     verdict       TEXT,
     scheduled_for TIMESTAMPTZ,
     created_by    TEXT REFERENCES users(id),
     created_name  TEXT,
     cleared_by    TEXT REFERENCES users(id),
     cleared_name  TEXT,
     cleared_at    TIMESTAMPTZ,
     aired_at      TIMESTAMPTZ,
     ended_at      TIMESTAMPTZ,
     note          TEXT,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS broadcast_items_open ON broadcast_items(election_id, state, created_at)`,
  `CREATE INDEX IF NOT EXISTS broadcast_items_kind ON broadcast_items(election_id, kind, created_at)`,
  /* The playout queue's own question — what is scheduled next — asked often
     enough on a long night to be worth its own index. */
  `CREATE INDEX IF NOT EXISTS broadcast_items_schedule ON broadcast_items(election_id, scheduled_for)`,
  /* Held while a post is being sent, so two presses cannot send it twice.
     See broadcastItems.claim. */
  `ALTER TABLE broadcast_items ADD COLUMN IF NOT EXISTS sending_until TIMESTAMPTZ`,

  /* ── WHAT EACH PLATFORM DID WITH A POST ──────────────────────────────────
     One row per attempt per platform, never updated: a resend is a second
     row. "Did it go to Facebook" is then answered by the platform's own id
     and link rather than by the item being on air, and "it failed at 21:40
     and went at 21:43" stays visible afterwards instead of being overwritten
     by the success. See lib/publish.js for what each status means. */
  `CREATE TABLE IF NOT EXISTS broadcast_dispatches (
     id           TEXT PRIMARY KEY,
     item_id      TEXT NOT NULL REFERENCES broadcast_items(id) ON DELETE CASCADE,
     election_id  TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
     platform     TEXT NOT NULL,
     status       TEXT NOT NULL,
     remote_id    TEXT,
     remote_url   TEXT,
     error        TEXT,
     note         TEXT,
     by_id        TEXT REFERENCES users(id),
     by_name      TEXT,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS broadcast_dispatches_item ON broadcast_dispatches(election_id, item_id, created_at)`,

  /* ── WHO IS STANDING, WITH THEIR FACE ─────────────────────────────────────
     One row per party per contest per project: the candidate's name and a
     portrait, drawn on every result card that names that party. The portrait
     is a small JPEG held as a data address — resized in the browser to 480
     pixels before it is sent, so a row is tens of kilobytes — because the
     renderer draws on the server with no network, and a picture it has to
     fetch is a picture that can fail to arrive mid-bulletin. */
  `CREATE TABLE IF NOT EXISTS contestants (
     id           TEXT PRIMARY KEY,
     election_id  TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
     race         TEXT NOT NULL,
     party        TEXT NOT NULL,
     name         TEXT NOT NULL,
     running_mate TEXT,
     photo        TEXT,
     updated_by   TEXT REFERENCES users(id),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS contestants_election_id_race_party_key ON contestants(election_id, race, party)`,

  /* ══ AN AGENT'S UPDATES: THE POLLING DAY, STEP BY STEP ════════════════════
     "Materials have arrived", "voting has started", "counting has begun" —
     sent by the agent at the booth, in the order the day happens. Kept here
     first, so the room sees them whether or not Agent360 is connected; the
     steps Agent360 scores are also sent there. See lib/agent-day.js.

     One row per press, not one per step: a step sent twice after a dropped
     signal is two rows, and the earliest is when it happened. */
  `CREATE TABLE IF NOT EXISTS unit_updates (
     id             TEXT PRIMARY KEY,
     election_id    TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
     unit_code      TEXT NOT NULL,
     coordinator_id TEXT NOT NULL REFERENCES coordinators(id) ON DELETE CASCADE,
     step           TEXT NOT NULL,
     lat            DOUBLE PRECISION,
     lon            DOUBLE PRECISION,
     accuracy       DOUBLE PRECISION,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS unit_updates_agent ON unit_updates(coordinator_id, election_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS unit_updates_unit ON unit_updates(election_id, unit_code, created_at)`,

  /* ══ A COUNT EVERY INSTANCE CAN SEE ══════════════════════════════════════
     The sign-in limiter counted failures in one process's memory, which on a
     platform that runs the application in forty instances under load means
     forty separate budgets and a caller handed a fresh one every time they
     are routed somewhere new. See lib/shared-counter.js.

     One row per bucket per window. The window start is part of the key, so a
     new window is a new row and nothing has to be reset — which means there
     is no moment where a reset and an increment can cross.

     Rows are never updated after their window closes, so the sweep below is
     a delete of things nobody will read again rather than a vacuum of live
     data. It is called opportunistically, the way the session sweep is. */
  `CREATE TABLE IF NOT EXISTS rate_counters (
     bucket       TEXT NOT NULL,
     window_start TIMESTAMPTZ NOT NULL,
     n            INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (bucket, window_start)
   )`,
  `CREATE INDEX IF NOT EXISTS rate_counters_window ON rate_counters(window_start)`,

  /* ══ THE INDEXES THE BUSY NIGHT NEEDS ════════════════════════════════════
     Every index above was added for a query somebody wrote. These are added
     for a query somebody *runs a million times*, which is a different test
     and is the one this product had never applied to itself.

     ── BUILD THEM BEFORE THE DEPLOY, NOT DURING IT ───────────────────────
     A plain CREATE INDEX takes a lock that blocks writes on the table until
     it finishes. On an empty database that is instant and this is the right
     place for it. On a table already holding millions of returns it is
     minutes of agents unable to file, at boot, which is the worst possible
     moment. `npm run db:indexes` creates exactly these, concurrently, with
     no lock held — run it against a live database *before* deploying, and
     these statements then find the indexes already there and do nothing.

     ── THE BOARD, NARROWED TO A PLACE ────────────────────────────────────
     The rooms filter returns by ground, and `within` in lib/territory.js
     writes that filter as `substr(unit_code, 1, 5) IN (…)` — the first five
     characters of a booth's code are the local government it sits in.

     A plain index on `unit_code` cannot serve that. The database has no way
     to know that `substr` of an indexed column is derivable from the index,
     so it reads every return in the project and applies the test to each one.
     That is the single most expensive thing the busiest screen in the product
     does, and it was doing it on every refresh, for every viewer.

     An index on the expression itself is the one thing that fixes it: the
     database recognises the same expression in the query and does a range
     scan. `substr(text, int, int)` is immutable, so it may be indexed.

     ── AND IT HAS TO BE SPELLED THE WAY THE QUERY SPELLS IT ──────────────
     Character for character. `substr(unit_code,1,5)` and
     `substring(unit_code from 1 for 5)` mean the same thing to a person and
     are two different expressions to the planner, and the second one silently
     gets no index at all. If `within` is ever rewritten, this comes with it. */
  `CREATE INDEX IF NOT EXISTS results_by_lga
     ON results(election_id, race, substr(unit_code, 1, 5))`,

  /* The same narrowing, on the counted rows only — which is what every tally
     reads. A partial index is a fraction of the size of the full one and is
     the only one this query can use, because the status test is in the index
     rather than applied after it. */
  `CREATE INDEX IF NOT EXISTS results_counted_by_lga
     ON results(election_id, race, substr(unit_code, 1, 5))
     WHERE status IN ('SUBMITTED','VERIFIED')`,

  /* And for declared figures, whose narrowing is `substr(place_key, 1, 5)`
     for the same reason and with the same trap. See `withinDeclared`. */
  `CREATE INDEX IF NOT EXISTS declared_by_lga
     ON declared(election_id, race, substr(place_key, 1, 5))`,

  /* The "what has just landed" query on every room, every twenty seconds,
     for every viewer. Ordered the way it is read so the database can stop
     after the first twenty-five rows rather than sorting the night. */
  `CREATE INDEX IF NOT EXISTS results_recent
     ON results(election_id, race, submitted_at DESC)`,

  /* An upload desk's own work, newest first. Without this the filing screen
     scans every return in the project to find one account's twenty. */
  `CREATE INDEX IF NOT EXISTS results_by_uploader
     ON results(election_id, submitted_by, submitted_at DESC)`,

  /* The agents' own returns, asked on every load of their screen. */
  `CREATE INDEX IF NOT EXISTS results_by_coordinator
     ON results(election_id, coordinator_id, submitted_at DESC)`,

  /* The incident feed, which is read the same way the return feed is. */
  `CREATE INDEX IF NOT EXISTS incidents_recent
     ON incidents(election_id, created_at DESC)`,

  /* The audit trail, read newest-first by one actor or by everybody. Both
     are this index; without the actor column it was a scan per administrator
     opening the page. */
  `CREATE INDEX IF NOT EXISTS audit_by_actor ON audit(actor_id, created_at DESC)`,

  /* A session lookup happens on *every request from every signed-in person*,
     which makes it the single hottest query in the product. It is a primary
     key lookup already; what it did not have was a way to sweep expired rows
     without reading the table. */
  `CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)`,
  `CREATE INDEX IF NOT EXISTS coordinator_sessions_expiry
     ON coordinator_sessions(expires_at)`,

  /* The outbox drain reads exactly this and nothing else: what is still owed,
     oldest first, that is not already being retried too fast. The existing
     partial index covers the ordering; this adds the try count, which the
     drain uses to back a failing item off rather than spin on it. */
  `ALTER TABLE dumpsite_outbox ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS dumpsite_outbox_due
     ON dumpsite_outbox(next_try_at) WHERE delivered_at IS NULL`,

  /* ══ WHERE THE HEAVY BYTES ARE ══════════════════════════════════════════
     Photographs and the bodies of deliveries already made are the only two
     things in this database that grow without a ceiling. Given a second
     database they are held there instead, and these two columns are how a
     row says so. Both default to false, so every row already filed keeps
     answering exactly as it did — the bytes are in this database, and this
     is where they are read from.

     The column is the truth, not the setting. A deployment that is given a
     second database, moves what it has, and later has it taken away does not
     silently serve nothing: the row still says the bytes are elsewhere, and
     the accessor below says so out loud rather than returning an empty
     picture. */
  `ALTER TABLE media ADD COLUMN IF NOT EXISTS bytes_elsewhere BOOLEAN NOT NULL DEFAULT false`,

  /* How big a photograph is, kept beside the row rather than measured from
     the column.

     ── BECAUSE THE COLUMN IS ABOUT TO BE SOMEWHERE ELSE ──────────────────
     The health screen adds up OCTET_LENGTH(bytes) to answer "how much
     evidence is this deployment holding", and that figure is described on
     the screen as the one that decides when photographs have to stop living
     in a database at all. Move the bytes and that sum goes to zero while the
     photographs are all still there — a reassuring number that is a lie, on
     the one screen whose entire job is not telling comfortable ones.

     So the size is recorded when the photograph is filed and stays in this
     database wherever the bytes go. The backfill matches nothing the second
     time it runs, which is the rule every statement in this list obeys. */
  `ALTER TABLE media ADD COLUMN IF NOT EXISTS size INTEGER`,
  `UPDATE media SET size = OCTET_LENGTH(bytes) WHERE size IS NULL`,
  `ALTER TABLE dumpsite_outbox ADD COLUMN IF NOT EXISTS body_elsewhere BOOLEAN NOT NULL DEFAULT false`,

  /* ── A WHATSAPP NUMBER CAN BELONG TO AN AGENT ────────────────────────────
     Contacts could only be tied to a staff account (`user_id`), so an agent
     who linked their phone was VERIFIED with nobody behind it, and every
     return they filed was held for an officer forever. The gate now ties each
     approved number to its person on arrival; agents need a column of their
     own because they are not in `users`. */
  `ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS coordinator_id TEXT REFERENCES coordinators(id)`,


  ...ROOM_MIGRATIONS,

  /* ══════════════════════════════════════════════════════════════════════
     EACH BALLOT IN ITS OWN TABLE

     Presidential, senate, House and governorship results are stored in
     tables of their own — results_presidential, results_senate,
     results_representatives, results_governorship — with assembly and
     council results in results_other. `results` is the parent they hang
     off, so every query in this product that reads or writes `results`
     keeps working unchanged and Postgres sends each row to its ballot's
     table by its `race`. A senate figure cannot be stored beside a
     presidential one even by a mistaken query.

     ── HOW THE EXISTING ROWS GET THERE ─────────────────────────────────
     One block, so it is all or nothing: the indexes and foreign keys are
     read off the old table, it is renamed aside, the split table is built
     with the same columns, defaults and checks, every row is copied, and
     the indexes and keys are put back. The primary key becomes (id, race),
     because Postgres requires a split table's keys to include what it is
     split by; ids are random and stay unique on their own. A database that
     is already split is left alone.
     ══════════════════════════════════════════════════════════════════════ */
  `DO $split$
   DECLARE
     idx  text[];
     keys text[];
     d    text;
   BEGIN
     IF EXISTS (SELECT 1 FROM pg_partitioned_table WHERE partrelid = 'public.results'::regclass) THEN
       RETURN;
     END IF;

     SELECT COALESCE(array_agg(indexdef), '{}') INTO idx
       FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'results' AND indexname <> 'results_pkey';

     SELECT COALESCE(array_agg(format('ALTER TABLE public.results ADD CONSTRAINT %I %s', conname, pg_get_constraintdef(oid))), '{}') INTO keys
       FROM pg_constraint
      WHERE conrelid = 'public.results'::regclass AND contype = 'f';

     ALTER TABLE public.results RENAME TO results_unsplit;

     CREATE TABLE public.results (
       LIKE public.results_unsplit INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE INCLUDING COMMENTS
     ) PARTITION BY LIST (race);

     CREATE TABLE public.results_presidential    PARTITION OF public.results FOR VALUES IN ('PRESIDENTIAL');
     CREATE TABLE public.results_senate          PARTITION OF public.results FOR VALUES IN ('SENATE');
     CREATE TABLE public.results_representatives PARTITION OF public.results FOR VALUES IN ('REPRESENTATIVES');
     CREATE TABLE public.results_governorship    PARTITION OF public.results FOR VALUES IN ('GOVERNORSHIP');
     CREATE TABLE public.results_other           PARTITION OF public.results DEFAULT;

     INSERT INTO public.results SELECT * FROM public.results_unsplit;
     DROP TABLE public.results_unsplit;

     ALTER TABLE public.results ADD CONSTRAINT results_pkey PRIMARY KEY (id, race);
     FOREACH d IN ARRAY keys LOOP EXECUTE d; END LOOP;
     FOREACH d IN ARRAY idx LOOP EXECUTE d; END LOOP;
   END
   $split$`,
];

/**
 * Bring the schema up to date, once, however many processes try at once.
 *
 * ── KEYED BY WHAT THE STATEMENT SAYS, NOT WHERE IT SITS ────────────────────
 * This used to record migrations by their index in the array, which is fine
 * until somebody adds one in the middle. Then every statement after it
 * renumbers: ones that have already run look pending, and ones that have
 * never run inherit an index already marked done and are skipped forever.
 * That is not a theoretical failure. A column was added to a CREATE TABLE
 * that had already run, then moved into an ALTER, and the ALTER inherited a
 * finished index. The column existed in the schema everybody read and in no
 * database anybody ran, and the only symptom was a query failing in
 * production against a table that looked correct in the source.
 *
 * So the key is a hash of the statement itself. Position stops mattering,
 * reordering stops mattering, and a statement that has genuinely never run is
 * identified by what it does rather than by where it happens to be. Editing
 * an existing statement gives it a new hash and runs it again, which is why
 * every statement here must stay safe to run twice: `IF NOT EXISTS`,
 * `ON CONFLICT DO NOTHING`, or a `WHERE` that matches nothing the second time.
 *
 * ── AND WHY THE LOCK IS NOT OPTIONAL ───────────────────────────────────────
 * More than one process runs this, and not only on election night: `next
 * build` collects page data in parallel workers, each of which evaluates this
 * module. Reading the done-set and writing to it are two steps, and without a
 * lock across both, two workers both see a statement as pending and both run
 * it. A Postgres advisory lock does what `BEGIN IMMEDIATE` did for sqlite: the
 * second waits at the door rather than racing through it. It is released in a
 * `finally`, because a lock held by a crashed migration hangs every later boot.
 */
const LOCK = 360_360;

let migrated = null;

export async function migrate() {
  /* Once per process, and concurrent callers share the one attempt rather
     than each starting their own. */
  if (migrated) return migrated;

  migrated = (async () => {
    await exec(
      `CREATE TABLE IF NOT EXISTS _migrations (
         hash   TEXT PRIMARY KEY,
         note   TEXT,
         run_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`
    );

    /* The original table was keyed by an integer, and that column was NOT
       NULL, so a hash-only row could not be written beside the old ones. The
       column is dropped rather than worked around: the numbers recorded in it
       are a record of a scheme that did not work, and keeping them would only
       preserve the constraint that broke the new one. */
    await exec("ALTER TABLE _migrations DROP COLUMN IF EXISTS n");
    await exec("ALTER TABLE _migrations ADD COLUMN IF NOT EXISTS hash TEXT");
    await exec("ALTER TABLE _migrations ADD COLUMN IF NOT EXISTS note TEXT");
    /* The uniqueness the conflict clause below depends on, declared here
       rather than assumed from whatever the table used to be keyed by. A
       database that has lived through a scheme change is exactly the one that
       will not have the constraint you expect. */
    await exec("CREATE UNIQUE INDEX IF NOT EXISTS _migrations_hash ON _migrations(hash)");

    await sql.query("SELECT pg_advisory_lock($1)", [LOCK]);
    try {
      const rows = await sql.query("SELECT hash FROM _migrations WHERE hash IS NOT NULL");
      const done = new Set(rows.map((row) => row.hash));

      for (const statement of MIGRATIONS) {
        const hash = createHash("sha256").update(statement).digest("hex").slice(0, 32);
        if (done.has(hash)) continue;

        await exec(statement);
        await sql.query(
          "INSERT INTO _migrations (hash, note) VALUES ($1, $2) ON CONFLICT (hash) DO NOTHING",
          [hash, statement.replace(/\s+/g, " ").trim().slice(0, 120)]
        );
      }
    } finally {
      await sql.query("SELECT pg_advisory_unlock($1)", [LOCK]);
    }
  })();

  return migrated;
}

/* ------------------------------------------------------------------ shapes */

/**
 * The situation room's part of an account: the desks it holds beside its
 * first, the ground it was assigned, and what it was granted by name. A
 * stored value that does not parse is read as nothing, never as everything.
 */
function roomFields(row) {
  const list = (text) => {
    try {
      const value = JSON.parse(text ?? "[]");
      return Array.isArray(value) ? value.map(String) : [];
    } catch {
      return [];
    }
  };
  return { roles: list(row.roles), grants: list(row.grants), ground: row.ground ?? null };
}

/** SQLite has no boolean and no Date; the seams are converted here, once. */
function toUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    passwordHash: row.password_hash,
    role: row.role,
    scope: row.scope,
    /* Which of the day's contests this account covers, and how much of the
       country. Null in both is the whole federation and every contest, which
       is what an administrator holds and what every account issued before
       these columns existed holds. See lib/territory.js. */
    race: row.race ?? null,
    territory: row.territory ?? null,
    ...roomFields(row),
    /* ACTIVE, PENDING or DECLINED. A signup is a real account from the moment
       it is made — it can sign in, and it is told plainly that it is waiting —
       but nothing it files enters the count until somebody approves it. */
    status: row.status ?? "ACTIVE",
    approvedAt: row.approved_at ? at(row.approved_at) : null,
    approvedBy: row.approved_by ?? null,
    disabledAt: row.disabled_at ? at(row.disabled_at) : null,
    lastLoginAt: row.last_login_at ? at(row.last_login_at) : null,
    createdAt: at(row.created_at),
  };
}

/* ------------------------------------------------------------------- users */

export const users = {
  async findByEmail(email) {
    return toUser((await db.prepare("SELECT * FROM users WHERE email = ?").get(email)));
  },

  async findByPhone(phone) {
    return toUser((await db.prepare("SELECT * FROM users WHERE phone = ?").get(phone)));
  },

  async findById(id) {
    return toUser((await db.prepare("SELECT * FROM users WHERE id = ?").get(id)));
  },

  async markSignedIn(id) {
    (await db.prepare("UPDATE users SET last_login_at = now() WHERE id = ?").run(id));
  },

  /** Used by the seed script, which is the only way an account is created. */
  async upsert({
    name,
    email,
    phone,
    passwordHash,
    role = "VIEWER",
    scope = null,
    /* Both default to null, which reads as the whole federation and every
       contest. A caller that means to narrow an account has to say so. */
    race = null,
    territory = null,
  }) {
    const existing = email ? await users.findByEmail(email) : null;

    if (existing) {
      (await db.prepare(
        `UPDATE users SET name = ?, phone = ?, password_hash = ?, role = ?, scope = ?,
                          race = ?, territory = ?, disabled_at = NULL
         WHERE id = ?`
      ).run(name, phone, passwordHash, role, scope, race, territory, existing.id));
      return users.findById(existing.id);
    }

    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO users (id, name, email, phone, password_hash, role, scope, race, territory)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, name, email ?? null, phone ?? null, passwordHash, role, scope, race, territory));
    return users.findById(id);
  },

  /**
   * A coordinator asking to be let in.
   *
   * ── WHY THIS IS NOT `upsert` WITH A FLAG ───────────────────────────────
   * `upsert` is the administrator's tool: it takes an existing account and
   * makes it whatever was asked for, including re-enabling a disabled one.
   * Pointing a public form at that is how somebody signs up with the email of
   * an account that was shut off last month and gets it back. This only ever
   * inserts, it can only ever produce a PENDING coordinator tied to the booth
   * they named, and a clash is refused by the caller before it reaches here.
   */
  async request({ name, email, phone, passwordHash, scope }) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO users (id, name, email, phone, password_hash, role, scope, status)
       VALUES (?, ?, ?, ?, ?, 'PU_AGENT', ?, 'PENDING')`
    ).run(id, name, email ?? null, phone ?? null, passwordHash, scope ?? null));
    return users.findById(id);
  },

  /**
   * Every account, newest first.
   *
   * ── WHY THE PASSWORD HASH COMES BACK WITH IT ────────────────────────────
   * It does not, and cannot: `toUser` lifts it into the shape, so the one
   * screen that lists accounts must never render the object wholesale. The
   * users page names the fields it draws, one at a time, for that reason.
   *
   * Capped rather than paged. An account is issued by hand, one at a time,
   * down a phone line — a deployment with more than a couple of hundred of
   * them has a different problem than pagination, and the cap means a screen
   * cannot be turned into a full table scan by a stray query string.
   */
  async all(take = 250) {
    return (await db
      .prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT ?")
      .all(Math.min(Math.max(1, take), 500)))
      .map(toUser);
  },

  /**
   * How many accounts of each role, and how many of those can actually sign in.
   *
   * Counted in the database rather than by reducing `all()` in JavaScript, so
   * the figure is the whole table and not the first page of it — a tally that
   * silently agrees with its own cap is the kind of wrong nobody checks.
   */
  async tally() {
    const rows = await db
      .prepare(
        `SELECT role,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'ACTIVE' AND disabled_at IS NULL)::int AS active,
                COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                COUNT(*) FILTER (WHERE disabled_at IS NOT NULL)::int AS disabled
           FROM users
          GROUP BY role`
      )
      .all();

    const byRole = {};
    for (const row of rows) {
      byRole[row.role] = {
        total: Number(row.total),
        active: Number(row.active),
        pending: Number(row.pending),
        disabled: Number(row.disabled),
      };
    }
    return byRole;
  },

  /** The approval queue, oldest first: whoever has waited longest is at the top. */
  async pending(take = 60) {
    return (await db
      .prepare(
        "SELECT * FROM users WHERE status = 'PENDING' ORDER BY created_at LIMIT ?"
      )
      .all(take))
      .map(toUser);
  },

  async pendingCount() {
    return Number(
      (await db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'PENDING'").get())?.n ?? 0
    );
  },

  /**
   * Let them in, and record who did.
   *
   * The booth may be corrected on the way through: an agent typing their own
   * unit code on a phone is the single likeliest thing on this form to be
   * wrong, and the administrator approving them is usually the person who
   * knows what it should have been.
   */
  async approve(id, { by, scope = null }) {
    (await db.prepare(
      `UPDATE users
          SET status = 'ACTIVE', approved_by = ?, approved_at = now(),
              scope = COALESCE(?, scope), disabled_at = NULL
        WHERE id = ? AND status <> 'ACTIVE'`
    ).run(by ?? null, scope, id));
    return users.findById(id);
  },

  /**
   * Turn them down.
   *
   * The row stays. A declined signup that was deleted is one somebody can make
   * again five minutes later with the same details, and nobody reviewing it
   * the second time would know it had been refused the first.
   */
  async decline(id, { by }) {
    (await db.prepare(
      `UPDATE users
          SET status = 'DECLINED', approved_by = ?, approved_at = now(), disabled_at = now()
        WHERE id = ?`
    ).run(by ?? null, id));
    return users.findById(id);
  },
};

/* ---------------------------------------------------------------- sessions */

export const sessions = {
  async create({ id, userId, expiresAt, userAgent }) {
    (await db.prepare(
      "INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)"
    ).run(id, userId, expiresAt.toISOString(), userAgent ?? null));
  },

  /**
   * The session and its account in one statement.
   *
   * Joined rather than fetched separately so a disabled account and a missing
   * session cannot be answered by two code paths that drift apart.
   */
  async findWithUser(id) {
    const row = (await db
      .prepare(
        `SELECT s.expires_at, u.id, u.name, u.email, u.phone, u.role, u.scope,
                u.race, u.territory, u.status, u.disabled_at, u.roles, u.ground, u.grants
           FROM sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.id = ?`
      )
      .get(id));

    if (!row) return null;
    if (at(row.expires_at) < new Date()) return null;
    if (row.disabled_at) return null;

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      scope: row.scope,
      /* Read on the same join rather than by a second query, because every
         room page narrows its figures by these two and a page that had to ask
         again would ask on every render. Null in both is the federation. */
      race: row.race ?? null,
      territory: row.territory ?? null,
      /* Carried on the session so the guard can tell a coordinator waiting for
         approval from one who has it, without a second query on every request
         of every page. A pending account signs in and is told where it stands;
         it does not get a dashboard and it cannot file. */
      status: row.status ?? "ACTIVE",
      ...roomFields(row),
    };
  },

  async destroy(id) {
    (await db.prepare("DELETE FROM sessions WHERE id = ?").run(id));
  },

  async sweepExpired() {
    (await db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString()));
  },
};

/* ------------------------------------------------------------------ media */

export const media = {
  /**
   * Store one photograph against an incident.
   *
   * Only ever called with bytes the server has already re-encoded, never with
   * whatever arrived from the browser. See app/field/actions.js.
   */
  async attach({ incidentId, mime, bytes, width, height }) {
    const id = randomUUID();
    const hash = createHash("sha256").update(bytes).digest("hex");

    /* The second database first, then the row. The other order leaves a row
       pointing at bytes that are not there yet; this one, at worst, leaves
       bytes nobody asks for. Unconfigured or unreachable, this is false and
       the bytes go where they always went. */
    const elsewhere = await keepMediaBytes({ id, mime, bytes, hash });

    (await db.prepare(
      `INSERT INTO media (id, incident_id, mime, bytes, width, height, hash, bytes_elsewhere, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, incidentId, mime, elsewhere ? EMPTY : bytes,
      width ?? null, height ?? null, hash, elsewhere, bytes.length
    ));
    return { id, hash };
  },

  /**
   * Store one photograph of an agent.
   *
   * ── THE SAME TABLE AS AN INCIDENT'S PHOTOGRAPH, ON PURPOSE ───────────────
   * Same kind of object — bytes this server checked, hashed, small — and a
   * second table would mean two size limits, two sniffing routines and two
   * chances to store whatever a browser sent. The incident is optional on the
   * row and the coordinator is optional; every row belongs to exactly one.
   */
  async attachToCoordinator({ coordinatorId, mime, bytes }) {
    const id = randomUUID();
    const hash = createHash("sha256").update(bytes).digest("hex");
    const elsewhere = await keepMediaBytes({ id, mime, bytes, hash });
    (await db.prepare(
      `INSERT INTO media (id, coordinator_id, mime, bytes, hash, bytes_elsewhere, size)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, coordinatorId, mime, elsewhere ? EMPTY : bytes, hash, elsewhere, bytes.length));
    return { id, hash };
  },

  /** One agent's photograph, bytes and all, for the screen that shows it. */
  async forCoordinator(coordinatorId) {
    const row = await db
      .prepare(
        `SELECT id, mime, bytes, hash, bytes_elsewhere FROM media
          WHERE coordinator_id = ? ORDER BY created_at DESC LIMIT 1`
      )
      .get(coordinatorId);
    if (!row) return null;
    return { id: row.id, mime: row.mime, bytes: await bytesOf(row), hash: row.hash };
  },

  /** Metadata only, never the bytes, so a feed query stays cheap. */
  async forIncidents(ids) {
    if (!ids.length) return new Map();
    const marks = ids.map(() => "?").join(",");
    const rows = (await db
      .prepare(
        `SELECT id, incident_id, mime, width, height, hash
           FROM media WHERE incident_id IN (${marks}) ORDER BY created_at ASC`
      )
      .all(...ids));

    const grouped = new Map();
    for (const row of rows) {
      const list = grouped.get(row.incident_id) ?? [];
      list.push({ id: row.id, mime: row.mime, width: row.width, height: row.height, hash: row.hash });
      grouped.set(row.incident_id, list);
    }
    return grouped;
  },

  /** The bytes, for the authenticated route that serves them. */
  async bytes(id) {
    const row = await db
      .prepare("SELECT mime, bytes, hash, bytes_elsewhere FROM media WHERE id = ?")
      .get(id);
    if (!row) return null;

    return { mime: row.mime, hash: row.hash, bytes: await bytesOf(row, id) };
  },
};

/* An empty column, for a row whose bytes are held in the second database. The
   column stays NOT NULL: a photograph with no row at all is a photograph
   nobody can find, and a nullable column is how that starts. */
const EMPTY = Buffer.alloc(0);

/**
 * A photograph's bytes, from wherever this row says they are.
 *
 * ── bytea COMES BACK AS TEXT ───────────────────────────────────────────────
 * sqlite handed back a Buffer. Postgres over HTTP hands back the hex string
 * Postgres prints for a bytea, "\x89504e47...", and a Response built from that
 * serves the literal characters with an image Content-Type: a broken picture
 * on every incident, and nothing in the logs, because as far as the stack is
 * concerned it worked. Converted here so no caller has to know which engine —
 * or, now, which database — is underneath.
 *
 * ── AND WHY AN UNREACHABLE SECOND DATABASE THROWS ──────────────────────────
 * The alternative is serving zero bytes under an image content type: a broken
 * picture beside an incident on election night, with nothing anywhere saying
 * why. This is evidence. Failing loudly, naming the setting that would bring
 * it back, beats quietly showing nothing.
 */
async function bytesOf(row, id = row.id) {
  if (row.bytes_elsewhere) {
    const kept = await mediaBytes(id);
    if (kept?.bytes) return kept.bytes;
    throw new Error(
      `The bytes of photograph ${id} are held in the second database, which could not be ` +
        "reached. Check SECOND_DATABASE_URL — see lib/second-database.js."
    );
  }

  if (row.bytes == null) return EMPTY;
  return typeof row.bytes === "string" && row.bytes.startsWith("\\x")
    ? Buffer.from(row.bytes.slice(2), "hex")
    : Buffer.from(row.bytes);
}

/* --------------------------------------------------------- access requests */

export const accessRequests = {
  async create(values) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO access_requests
         (id, organisation, name, email, phone, kind, election, units, message, race, territory)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      values.organisation,
      values.name,
      values.email,
      values.phone,
      values.kind,
      values.election,
      values.units,
      values.message,
      /* Which contest, and over what ground. Both are chosen from lists rather
         than typed, and both are what the approval screen issues the account
         against — so the thing somebody asked for and the thing they are given
         are the same thing, written the same way, and can be compared. */
      values.race ?? null,
      values.territory ?? null
    ));
    return id;
  },

  async recent(take = 20) {
    return (await db
      .prepare("SELECT * FROM access_requests ORDER BY created_at DESC LIMIT ?")
      .all(take))
      .map(shapeRequest);
  },

  /**
   * How many are actually waiting to be answered.
   *
   * ── WHY THIS IS NOT `recent().length` ──────────────────────────────────
   * Because `recent` takes a limit, and a count derived from a capped list
   * silently agrees with its own cap: an overview that asked for the newest
   * five and counted them reported "5 waiting" whether five were waiting or
   * fifty. That is the exact failure `users.tally` is written to avoid a
   * few hundred lines above, and it is worse here — the figure sits on a
   * tile that decides whether anybody opens the queue at all.
   *
   * 'NEW' is the unanswered state; approved and declined requests are kept
   * rather than deleted, because a decision nobody can look up is a decision
   * nobody can question.
   */
  async waitingCount() {
    const row = await db
      .prepare("SELECT COUNT(*)::int AS n FROM access_requests WHERE status = 'NEW'")
      .get();
    return Number(row?.n ?? 0);
  },

  async get(id) {
    const row = await db.prepare("SELECT * FROM access_requests WHERE id = ?").get(id);
    return row ? shapeRequest(row) : null;
  },

  /**
   * Mark a request answered, and say what it became.
   *
   * ── WHY THE ACCOUNT ID IS KEPT AND NOT JUST THE STATUS ─────────────────
   * "Approved" alone leaves an administrator unable to answer the only
   * question anybody asks afterwards — what were they actually given? A room
   * that asked for Kaduna Central and was issued Kaduna is a mistake nobody
   * can find without this, because both requests read "approved" and only the
   * account says which ground it holds.
   */
  async decide(id, { status, userId = null }) {
    (await db
      .prepare("UPDATE access_requests SET status = ?, issued_user_id = ? WHERE id = ?")
      .run(status, userId, id));
  },
};

const shapeRequest = (row) => ({
  ...row,
  race: row.race ?? null,
  territory: row.territory ?? null,
  issuedUserId: row.issued_user_id ?? null,
  createdAt: at(row.created_at),
});

/* ----------------------------------------------------------------- results */

const toResult = (row) =>
  row && {
    id: row.id,
    unitCode: row.unit_code,
    stateCode: row.state_code,
    /* Which ballot paper these figures came off. Never inferred from the
       project: a project holds several contests and they are not the same
       count. */
    race: row.race ?? "PRESIDENTIAL",
    registered: row.registered,
    accredited: row.accredited,
    rejected: row.rejected,
    votes: JSON.parse(row.votes),
    /* Declared figures now live in their own table. This column predates it,
       the seeder still writes it, and a reader that silently dropped it left
       every consumer thinking there was no declared figure when there was. */
    inecTotal: row.inec_total ?? null,
    /* Three states, and they must stay distinguishable: null is no sheet at
       all, `compared: false` is a sheet that was attached and could not be
       read, and `compared: true` carries what the comparison found. Only the
       last is corroboration. */
    sheetMatch: row.sheet_match ? JSON.parse(row.sheet_match) : null,
    status: row.status,
    note: row.note,
    /* How the return reached the count: from the app at the booth, over
       WhatsApp, or typed into the filing screen by a desk. Stored since the
       column was added and never shaped out, so every screen that asked read
       undefined and fell back to "from the booth" — which is exactly the claim
       a return typed at a desk must not make. */
    source: row.source ?? "APP",
    repName: row.rep_name ?? null,

    /* ── FORM EC8A, BACK OUT AGAIN ──────────────────────────────────────────
       `?? null` and never `?? 0`. A box nobody captured and a box written 0
       are different facts, and the audit in lib/results.js checks an identity
       only when every box in it is a real figure — a null quietly withdraws
       that check instead of failing it against a number nobody wrote. */
    formSerial: row.form_serial ?? null,
    ballotsIssued: row.ballots_issued ?? null,
    unusedBallots: row.unused_ballots ?? null,
    spoiled: row.spoiled ?? null,
    statedValid: row.stated_valid ?? null,
    usedBallots: row.used_ballots ?? null,
    /* Three states: disputed, certified uncontested, and an officer who
       struck out neither. `?? null` keeps the third from reading as the
       second, which would record a certification nobody made. */
    contested: row.contested ?? null,
    sheetDate: row.sheet_date ?? null,
    agents: row.agents ? JSON.parse(row.agents) : null,
    position:
      row.lat == null
        ? null
        : { lat: row.lat, lon: row.lon, accuracy: row.accuracy, distance: row.distance_m },
    submittedBy: row.submitted_by,
    /* Set instead of `submittedBy` when the return came from a coordinator's
       own account rather than from a staff one. Exactly one of the pair is
       ever populated. */
    coordinatorId: row.coordinator_id ?? null,
    submittedAt: at(row.submitted_at),
    verifiedAt: row.verified_at ? at(row.verified_at) : null,
  };

/**
 * A scope that must be named.
 *
 * ── WHY THIS THROWS RATHER THAN DEFAULTING ─────────────────────────────────
 * Every one of these accessors reads or writes rows belonging to one election.
 * A default would make forgetting silent: a query would quietly read across all
 * projects, or a return would land in whichever one happened to be first, and
 * neither shows up as an error — only as figures that are subtly wrong on the
 * night. Loud and immediate beats plausible and wrong.
 */
function required(electionId, where) {
  if (!electionId) {
    throw new Error(
      `${where} needs an election. Pass the current project's id — see lib/election-scope.js.`
    );
  }
  return electionId;
}

/**
 * A position that must be named, for the same reason and with more force.
 *
 * ── WHY THERE IS NO DEFAULT HERE EITHER ────────────────────────────────────
 * A missing election reads the wrong project, which somebody notices. A
 * missing position sums a presidential return, a senate return and a
 * governorship return from the same booth into one figure, and that figure
 * looks entirely plausible. It is three counts added together and it is
 * nobody's result. Defaulting to the project's headline contest would have
 * been the tempting kindness; it would have made every unlabelled caller
 * quietly presidential, including the ones filing a governorship.
 */
function requiredRace(race, where) {
  const id = String(race ?? "").toUpperCase();
  if (!isRace(id)) {
    throw new Error(
      `${where} needs a position — one of ${RACE_IDS.join(", ")}. See lib/races.js.`
    );
  }
  return id;
}

/**
 * How long an answer about the board stays current.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE BOARD DOES NOT DEPEND ON WHO IS LOOKING, AND THAT IS WORTH MONEY
 *
 *  Every room refreshes itself every twenty seconds, and a refresh re-runs
 *  the whole server component — which asks these questions again. Two people
 *  watching the same contest over the same ground get the same numbers, by
 *  definition, so a thousand viewers were a thousand identical scans of the
 *  results table every twenty seconds, and a hundred thousand viewers were a
 *  hundred thousand.
 *
 *  Five seconds of sharing turns that into one query per instance per five
 *  seconds, whoever is watching. The load stops following the number of
 *  viewers and starts following the number of distinct questions, which is a
 *  few dozen and does not grow. See lib/cache.js, including the note about
 *  what may never go in there — nothing here is keyed by a person.
 *
 *  ── WHY FIVE SECONDS, WHEN THE PAGE REFRESHES EVERY TWENTY ─────────────
 *  Because the page is not the only reader. The broadcast graphic, the gap
 *  report, the assistant and the export all ask the same questions on their
 *  own schedules, and a window shorter than the slowest refresh means none of
 *  them is ever served something older than the page beside it. It is also
 *  short enough that a filed return shows up on the next refresh even if the
 *  invalidation below were somehow missed.
 * ══════════════════════════════════════════════════════════════════════════
 */
const BOARD_TTL_MS = 5_000;
/* And a little longer where slightly old figures beat making somebody wait.
   The page says how old its figures are, which is what makes this honest. */
const BOARD_STALE_MS = 10_000;

/**
 * A territory, as a cache key.
 *
 * ── IT HAS TO BE THE WHOLE TERRITORY, NOT ITS NAME ─────────────────────────
 * Two territories can share a name — "Surulere I" is a federal constituency
 * in Lagos and a local government elsewhere — and two rooms holding different
 * grounds that collided on a key would be served each other's totals. So the
 * key is built from the thing the query is actually narrowed by: the level
 * and the exact set of local governments.
 *
 * Sorted, because the same ground assembled in a different order is the same
 * ground and must not be a second cache entry.
 */
function territoryKey(territory) {
  if (!territory || territory.level === "NATION") return "all";
  if (!Array.isArray(territory.lgas)) return "all";
  return `${territory.level}:${[...territory.lgas].sort().join(",")}`;
}

/**
 * Forget every board answer about one project.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  AND IT IS DELIBERATELY *NOT* CALLED WHEN A RETURN IS FILED
 *
 *  The obvious thing is to clear the cache whenever a return lands, so that
 *  nobody is shown a total missing a booth they just watched arrive. That was
 *  the first version of this and it is wrong, for a reason that only shows up
 *  under the load the cache exists for.
 *
 *  Returns arrive in a three-hour tail after polls close. 884,000 of them
 *  over three hours is an average of roughly eighty a second, with peaks
 *  several times that. Clearing the cache on each one means clearing it
 *  eighty times a second — and a query that takes longer than a few
 *  milliseconds is superseded before it can be stored. The cache would
 *  never hold anything, on precisely the night it is the only thing keeping
 *  the database standing. The defence would switch itself off exactly when it
 *  was needed, and nothing would report it.
 *
 *  So filing relies on the window instead, which is five seconds. The page
 *  refreshes every fifteen to twenty. A booth that arrives is on the board on
 *  the next refresh either way, and the board says how old its figures are.
 *
 *  ── WHAT IS STILL WORTH CLEARING FOR ────────────────────────────────────
 *  Disputing a return, which takes it out of every sum. That is a desk making
 *  a decision, it happens a handful of times an evening rather than eighty
 *  times a second, and the person who made it is looking at the screen
 *  waiting to see it take effect.
 * ══════════════════════════════════════════════════════════════════════════
 */
function boardChanged(electionId) {
  if (electionId) invalidate(boardPrefix(electionId));
}

export const results = {
  /**
   * File or amend. One row per booth, enforced by the unique index rather than
   * by remembering to check first, a correction updates the row it belongs to,
   * and amending a verified return drops it back to unverified because the
   * check it passed was against different numbers.
   */
  async file(values) {
    const electionId = required(values.electionId, "results.file");
    const race = requiredRace(values.race, "results.file");
    const existing = await results.forUnit(values.unitCode, electionId, race);
    const votes = JSON.stringify(values.votes);

    if (existing) {
      (await db.prepare(
        `UPDATE results SET registered = ?, accredited = ?, rejected = ?, votes = ?,
           note = ?, lat = ?, lon = ?, accuracy = ?, distance_m = ?,
           /* ── EXACTLY ONE AUTHOR, RE-STATED ON EVERY AMENDMENT ────────
              Both columns are written every time, because an amendment can
              change who filed: a desk correcting a coordinator's return has to
              clear the coordinator, and setting only the column you have would
              leave a row claiming two authors. The database refuses that —
              see results_one_author — so getting this wrong fails loudly here
              rather than quietly producing a return nobody can attribute. */
           submitted_by = ?, coordinator_id = ?, submitted_at = now(),
           source = ?, rep_name = COALESCE(?, rep_name),
           /* Overwritten rather than kept: an amendment is new figures, and
              the old figures' agreement with a photograph says nothing about
              these. Carrying it forward would leave a corrected return
              wearing the corroboration of the one it replaced. */
           sheet_match = ?,
           /* ── FORM EC8A, IN FULL ────────────────────────────────────────
              The eight numbered boxes and the parts of the sheet that are
              not figures. COALESCE on none of them: an amendment that
              corrected box #8 downwards would otherwise keep the old figure,
              and the whole reason these are stored is that they are checked
              against each other. A blank is a real answer here — it means
              the agent did not capture that box — and it must be able to
              overwrite a figure that turned out to be wrong. */
           form_serial = ?, ballots_issued = ?, unused_ballots = ?, spoiled = ?,
           stated_valid = ?, used_ballots = ?, contested = ?, sheet_date = ?,
           agents = ?,
           status = 'SUBMITTED', verified_by = NULL, verified_at = NULL
         WHERE id = ?`
      ).run(
        values.registered,
        values.accredited,
        values.rejected,
        votes,
        values.note ?? null,
        values.position?.lat ?? null,
        values.position?.lon ?? null,
        values.position?.accuracy ?? null,
        values.position?.distance ?? null,
        values.submittedBy ?? null,
        values.coordinatorId ?? null,
        values.source ?? "APP",
        values.repName ?? null,
        values.sheetMatch ? JSON.stringify(values.sheetMatch) : null,
        values.formSerial ?? null,
        values.ballotsIssued ?? null,
        values.unusedBallots ?? null,
        values.spoiled ?? null,
        values.statedValid ?? null,
        values.usedBallots ?? null,
        values.contested ?? null,
        values.sheetDate ?? null,
        values.agents ? JSON.stringify(values.agents) : null,
        existing.id
      ));
      return { id: existing.id, amended: true };
    }

    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO results
         (id, election_id, race, unit_code, state_code, registered, accredited, rejected, votes, note,
          lat, lon, accuracy, distance_m, submitted_by, coordinator_id, source, rep_name, sheet_match,
          form_serial, ballots_issued, unused_ballots, spoiled, stated_valid, used_ballots,
          contested, sheet_date, agents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      electionId,
      race,
      values.unitCode,
      values.stateCode,
      values.registered,
      values.accredited,
      values.rejected,
      votes,
      values.note ?? null,
      values.position?.lat ?? null,
      values.position?.lon ?? null,
      values.position?.accuracy ?? null,
      values.position?.distance ?? null,
      /* One of these two is null and the other is not; the database enforces
         it. A staff account files through `submittedBy`, a polling unit
         coordinator through `coordinatorId`, and they are separate tables. */
      values.submittedBy ?? null,
      values.coordinatorId ?? null,
      /* How it reached us, so the board can say so, and who presided, which
         until now had nowhere to live at all. */
      values.source ?? "APP",
      values.repName ?? null,
      values.sheetMatch ? JSON.stringify(values.sheetMatch) : null,
      /* Everything else the sheet carries. Nullable throughout: a photograph
         may not show a box, and a null here means "not captured", which is
         not the same fact as a zero and is never rendered as one. */
      values.formSerial ?? null,
      values.ballotsIssued ?? null,
      values.unusedBallots ?? null,
      values.spoiled ?? null,
      values.statedValid ?? null,
      values.usedBallots ?? null,
      values.contested ?? null,
      values.sheetDate ?? null,
      values.agents ? JSON.stringify(values.agents) : null
    ));
    return { id, amended: false };
  },

  /**
   * One booth's return, in one election.
   *
   * ── THE ELECTION IS NOT OPTIONAL HERE ──────────────────────────────────
   * The unique index is (election_id, unit_code): a booth reports once per
   * election, not once ever. Looking a unit up without naming the election
   * returns whichever project happened to file it first — and `file` below
   * uses this to decide between an insert and an update, so an agent filing
   * booth 25/07/04/019 in a new project would have overwritten the 2023
   * result for that booth instead of creating a new row.
   */
  async forUnit(unitCode, electionId, race) {
    return toResult(
      await db
        .prepare("SELECT * FROM results WHERE unit_code = ? AND election_id = ? AND race = ?")
        .get(
          unitCode,
          required(electionId, "results.forUnit"),
          requiredRace(race, "results.forUnit")
        )
    );
  },

  /**
   * The polling units under one place that already have a return for this
   * ballot, as codes. What the WhatsApp unit list ticks off, so a coordinator
   * over a ward sees at a glance which units are still to come. `under` is a
   * place code ("04", "04/02", "04/02/05"); empty means everywhere.
   */
  async filedUnder(electionId, race, under = "") {
    if (!electionId || !race) return [];
    const rows = under
      ? await db
          .prepare("SELECT DISTINCT unit_code FROM results WHERE election_id = ? AND race = ? AND (unit_code = ? OR unit_code LIKE ?)")
          .all(electionId, race, under, `${under}/%`)
      : await db.prepare("SELECT DISTINCT unit_code FROM results WHERE election_id = ? AND race = ?").all(electionId, race);
    return rows.map((row) => row.unit_code);
  },

  /**
   * Every position this booth has reported, keyed by position.
   *
   * One query rather than five, because the form that asks the question is
   * asking it about all five at once: an agent opening their screen wants to
   * see which ballots they have already sent and which are still to come.
   */
  async forUnitAcrossRaces(unitCode, electionId) {
    const rows = await db
      .prepare("SELECT * FROM results WHERE unit_code = ? AND election_id = ?")
      .all(unitCode, required(electionId, "results.forUnitAcrossRaces"));

    return Object.fromEntries(rows.map((row) => [row.race ?? "PRESIDENTIAL", toResult(row)]));
  },

  async recent(take = 25, electionId, race, territory = null) {
    const id = required(electionId, "results.recent");
    const contest = requiredRace(race, "results.recent");
    const ground = within(territory);

    return cached(
      boardKey(`recent:${take}`, { electionId: id, race: contest, territory: territoryKey(territory) }),
      async () =>
        (await db
          .prepare(
            `SELECT * FROM results WHERE election_id = ? AND race = ?${ground.sql}
              ORDER BY submitted_at DESC LIMIT ?`
          )
          .all(id, contest, ...ground.params, take))
          .map(toResult),
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  /**
   * Disputed rows stay in the table and out of every sum.
   *
   * ── SHARED BETWEEN EVERYBODY ASKING THE SAME QUESTION ────────────────────
   * This is the heaviest read in the product and the one every room, board,
   * graphic and report runs. The answer depends on the contest and the ground
   * and on nothing about who is asking, so it is shared for a few seconds —
   * see BOARD_TTL_MS above. A hundred viewers arriving at the same instant
   * produce one query, not a hundred.
   */
  /**
   * Votes per party and booths reported, for every local government, in one
   * contest. What a senate or House Command adds up into seats: a district
   * or a constituency is a list of local governments, so this is the one
   * question its board needs to ask the database.
   *
   * Same unfolding as `totals` below, object and array rows both, grouped by
   * the first five characters of the unit code, which name its LGA.
   */
  async byLga(electionId, race, territory = null) {
    const id = required(electionId, "results.byLga");
    const contest = requiredRace(race, "results.byLga");
    const ground = within(territory);
    const ours = ground.sql.replaceAll("unit_code", "results.unit_code");

    return cached(
      boardKey("byLga", { electionId: id, race: contest, territory: territoryKey(territory) }),
      async () => {
        const [votes, booths] = await Promise.all([
          db
            .prepare(
              `SELECT lga, party, COALESCE(SUM(value), 0) AS n FROM (
                 SELECT substr(results.unit_code, 1, 5) AS lga, each.key AS party, each.value::numeric AS value
                   FROM results, LATERAL jsonb_each_text(results.votes::jsonb) AS each
                  WHERE results.election_id = ? AND results.race = ?
                    AND results.status IN ('SUBMITTED','VERIFIED')
                    AND jsonb_typeof(results.votes::jsonb) = 'object'${ours}
                 UNION ALL
                 SELECT substr(results.unit_code, 1, 5) AS lga, (item.ord - 1)::text AS party, item.value::numeric AS value
                   FROM results, LATERAL jsonb_array_elements_text(results.votes::jsonb) WITH ORDINALITY AS item(value, ord)
                  WHERE results.election_id = ? AND results.race = ?
                    AND results.status IN ('SUBMITTED','VERIFIED')
                    AND jsonb_typeof(results.votes::jsonb) = 'array'${ours}
               ) AS unfolded
               GROUP BY lga, party`
            )
            .all(id, contest, ...ground.params, id, contest, ...ground.params),
          db
            .prepare(
              `SELECT substr(unit_code, 1, 5) AS lga, COUNT(*) AS units FROM results
                WHERE election_id = ? AND race = ? AND status IN ('SUBMITTED','VERIFIED')${ground.sql}
                GROUP BY 1`
            )
            .all(id, contest, ...ground.params),
        ]);
        const byLga = {};
        for (const row of booths) byLga[row.lga] = { units: Number(row.units), votes: {} };
        for (const row of votes) {
          const party = voteName(row.party);
          if (!party) continue;
          const lga = (byLga[row.lga] ??= { units: 0, votes: {} });
          lga.votes[party] = (lga.votes[party] ?? 0) + Number(row.n);
        }
        return byLga;
      },
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  async counted(electionId, race, territory = null) {
    const id = required(electionId, "results.counted");
    const contest = requiredRace(race, "results.counted");
    const ground = within(territory);

    return cached(
      boardKey("counted", { electionId: id, race: contest, territory: territoryKey(territory) }),
      async () =>
        (await db
          .prepare(
            `SELECT * FROM results
              WHERE election_id = ? AND race = ? AND status IN ('SUBMITTED','VERIFIED')${ground.sql}
              ORDER BY submitted_at`
          )
          .all(id, contest, ...ground.params))
          .map(toResult),
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  /**
   * The same sum, done by the database instead of by this process.
   *
   * ══════════════════════════════════════════════════════════════════════════
   *  `tally` BELOW READS EVERY ROW TO ADD UP EIGHT NUMBERS
   *
   *  It is correct and it does not scale: at 176,846 booths across five
   *  contests, a finished general election is close to nine hundred thousand
   *  rows, each carrying a JSON object of party votes. Adding them up in this
   *  process means transferring all of that over the network, parsing it, and
   *  throwing it away — to produce a handful of totals.
   *
   *  This asks the database for the totals. The rows never leave it. The
   *  answer is a few dozen bytes whether there are eight returns or eight
   *  hundred thousand, and the time it takes stops depending on how far
   *  through the night the count is.
   *
   *  ── WHY BOTH STILL EXIST ────────────────────────────────────────────────
   *  `tally` is fed by `counted`, and every caller of `counted` needs the rows
   *  for something else as well — the map, the ticker, the divergence checks.
   *  Where the rows are wanted anyway, summing them here is free. Where only
   *  the totals are wanted, this is the one to call.
   * ══════════════════════════════════════════════════════════════════════════
   */
  async totals(electionId, race, territory = null) {
    const id = required(electionId, "results.totals");
    const contest = requiredRace(race, "results.totals");
    const ground = within(territory);

    return cached(
      boardKey("totals", { electionId: id, race: contest, territory: territoryKey(territory) }),
      async () => {
        /* Two statements rather than one. A single query joining the rows to
           their unfolded votes would count `registered` once per party on the
           ballot, which is the classic way to get a turnout figure eighteen
           times too large. */
        const [summary] = await db
          .prepare(
            `SELECT COUNT(*) AS units,
                    COALESCE(SUM(registered), 0) AS registered,
                    COALESCE(SUM(accredited), 0) AS accredited
               FROM results
              WHERE election_id = ? AND race = ? AND status IN ('SUBMITTED','VERIFIED')${ground.sql}`
          )
          .all(id, contest, ...ground.params);

        /* ── THE VOTES COLUMN IS TEXT HOLDING JSON, IN TWO SHAPES ─────────
           Cast, unfolded into one row per party, and summed. `jsonb_each_text`
           gives back strings, which is why the value is cast again before it
           is added — Postgres will not sum text, and a silent cast is not
           something to leave to chance on a vote total.

           ── AND THE SECOND SHAPE IS WHY THIS IS A UNION ──────────────────
           Returns are stored keyed by party. A handful were written as bare
           *arrays* before that was settled — which is the whole reason
           `voteName` below exists — and `jsonb_each_text` does not merely
           skip an array, it raises "cannot call jsonb_each_text on a scalar".
           One such row anywhere in a project would take the totals down
           entirely, on the busiest query in the product, with an error that
           names a function nobody called.

           So each shape is unfolded by the function that can read it, and the
           array's positions come back as "0", "1", "2" — exactly what
           `voteName` already knows how to turn back into a party. The two
           halves then add up to the same thing `tally` produces from the rows,
           which is the property that matters and is what makes the two
           interchangeable.

           There are no array rows on this deployment today. This is not
           speculative tidiness: a restored backup or another deployment's
           database is one `git pull` away from having them, and the failure
           is total rather than partial. */
        const ours = ground.sql.replaceAll("unit_code", "results.unit_code");
        const parties = await db
          .prepare(
            `SELECT party, COALESCE(SUM(value), 0) AS n FROM (
               SELECT each.key AS party, each.value::numeric AS value
                 FROM results,
                      LATERAL jsonb_each_text(results.votes::jsonb) AS each
                WHERE results.election_id = ? AND results.race = ?
                  AND results.status IN ('SUBMITTED','VERIFIED')
                  AND jsonb_typeof(results.votes::jsonb) = 'object'${ours}
               UNION ALL
               SELECT (item.ord - 1)::text AS party, item.value::numeric AS value
                 FROM results,
                      LATERAL jsonb_array_elements_text(results.votes::jsonb)
                        WITH ORDINALITY AS item(value, ord)
                WHERE results.election_id = ? AND results.race = ?
                  AND results.status IN ('SUBMITTED','VERIFIED')
                  AND jsonb_typeof(results.votes::jsonb) = 'array'${ours}
             ) AS unfolded
             GROUP BY party`
          )
          .all(id, contest, ...ground.params, id, contest, ...ground.params);

        const totals = {};
        for (const row of parties) {
          /* The same guard `tally` applies: a handful of the earliest returns
             were written as bare arrays, so their keys are "0", "1", "2" and
             would otherwise become parties named after their own positions. */
          const party = voteName(row.party);
          totals[party] = (totals[party] ?? 0) + Number(row.n ?? 0);
        }

        return {
          units: Number(summary?.units ?? 0),
          registered: Number(summary?.registered ?? 0),
          accredited: Number(summary?.accredited ?? 0),
          totals,
        };
      },
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  /**
   * How many returns are in each status, for this contest and this ground.
   *
   * ── WHY A SEPARATE QUERY AND NOT A COUNT OVER `counted` ──────────────────
   * `counted` deliberately keeps disputed rows out, because a tally that
   * included a return a desk has thrown out would be wrong. A dashboard about
   * *processing* needs exactly the row that tally is right to exclude: "how
   * many did we reject" is one of the eight figures the results operations
   * screen exists to print, and there is no way to derive it from a list it
   * has been filtered out of.
   *
   * Grouped in the database rather than fetched and counted here, for the same
   * reason `countByRace` is: it is drawn on a screen that refreshes every
   * fifteen seconds and it does not need the rows.
   */
  async statusCounts(electionId, race, territory = null) {
    const id = required(electionId, "results.statusCounts");
    const contest = requiredRace(race, "results.statusCounts");
    const ground = within(territory);

    return cached(
      boardKey("statusCounts", { electionId: id, race: contest, territory: territoryKey(territory) }),
      async () => {
        const rows = await db
          .prepare(
            `SELECT status, COUNT(*) AS n FROM results
              WHERE election_id = ? AND race = ?${ground.sql}
              GROUP BY status`
          )
          .all(id, contest, ...ground.params);

        return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
      },
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  /**
   * How many booths have reported each position, in one pass.
   *
   * What the filing screen and the position picker both need: not the figures,
   * only whether a contest has anything in it yet. Asked of the database as one
   * grouped count rather than five round trips, because it is drawn on every
   * render of the room's position selector.
   */
  async countByRace(electionId, territory = null) {
    const id = required(electionId, "results.countByRace");
    const ground = within(territory);

    return cached(
      boardKey("countByRace", { electionId: id, territory: territoryKey(territory) }),
      async () => {
        const rows = await db
          .prepare(
            `SELECT race, COUNT(*) AS n FROM results
              WHERE election_id = ? AND status IN ('SUBMITTED','VERIFIED')${ground.sql}
              GROUP BY race`
          )
          .all(id, ...ground.params);

        return Object.fromEntries(rows.map((row) => [row.race, Number(row.n)]));
      },
      { ttlMs: BOARD_TTL_MS, staleMs: BOARD_STALE_MS }
    );
  },

  /**
   * What one account has uploaded into this project, newest first.
   *
   * ── WHY A DESK NEEDS A DIFFERENT QUESTION FROM AN AGENT ──────────────────
   * An agent files for one booth, so "which of my five ballots are in?" is the
   * whole of what they need, and `forUnitAcrossRaces` answers it. A desk with
   * the upload power files for booths it is not standing at, dozens of them,
   * across positions — and that question has no answer for them at all. The
   * filing screen asked it anyway, got an empty object because the account has
   * no booth of its own, and told somebody who had just uploaded twenty
   * returns that nothing had been sent.
   *
   * Across every position on purpose: an upload desk works down a stack of
   * sheets, not across one booth's evening, and filtering to the position the
   * screen happens to be showing would hide most of its own work.
   */
  async uploadedBy(electionId, userId, take = 20) {
    return (await db
      .prepare(
        `SELECT * FROM results
          WHERE election_id = ? AND submitted_by = ?
          ORDER BY submitted_at DESC LIMIT ?`
      )
      .all(required(electionId, "results.uploadedBy"), userId, take))
      .map(toResult);
  },

  async setStatus(id, status, verifierId) {
    (await db.prepare(
      `UPDATE results SET status = ?,
         verified_by = CASE WHEN ? = 'VERIFIED' THEN ? ELSE NULL END,
         verified_at = CASE WHEN ? = 'VERIFIED' THEN now() ELSE NULL END
       WHERE id = ?`
    ).run(status, status, verifierId, status, id));

    /* ── DISPUTING A RETURN CHANGES EVERY TOTAL IT WAS IN ─────────────────
       `counted` deliberately excludes disputed rows, so marking one changes
       the board as surely as filing does. The project is not a parameter
       here — the caller has an id and nothing else — so this asks the row
       which project it belongs to rather than clearing every board in the
       product. One indexed lookup against a stale board is a good trade. */
    const [row] = await db.prepare("SELECT election_id FROM results WHERE id = ?").all(id);
    boardChanged(row?.election_id);
  },

  async tally(electionId, race, territory = null) {
    const rows = await results.counted(electionId, race, territory);
    const totals = {};
    let registered = 0;
    let accredited = 0;

    for (const row of rows) {
      registered += row.registered;
      accredited += row.accredited;
      /* ── ONE COLUMN, TWO SHAPES, AND WHY THIS GUARDS AGAINST IT ────────
         Returns are stored keyed by party. A handful were written as bare
         arrays before that was settled, and Object.entries over an array
         yields "0", "1", "2", so the tally grew phantom parties named after
         their own positions and quietly under-counted the real ones. Reading
         through voteName means either shape adds up to the same thing. */
      for (const [key, count] of Object.entries(row.votes ?? {})) {
        const party = voteName(key);
        totals[party] = (totals[party] ?? 0) + count;
      }
    }

    return { units: rows.length, registered, accredited, totals };
  },
};

/** A party id, whether the record was keyed by name or by position. */
function voteName(key) {
  if (!/^\d+$/.test(key)) return key;
  return [...parties, others][Number(key)]?.id ?? key;
}

/* --------------------------------------------------------------- incidents */

export const incidents = {
  async create(values) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO incidents (id, election_id, unit_code, state_code, kind, severity, detail_sealed, reported_by, coordinator_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      required(values.electionId, "incidents.create"),
      values.unitCode,
      values.stateCode,
      values.kind,
      values.severity,
      values.detailSealed ?? null,
      /* One author, as with results: a staff account, or an agent at a booth. */
      values.reportedBy ?? null,
      values.coordinatorId ?? null
    ));
    return id;
  },

  /** What one agent has reported, newest first, for their own Situations screen. */
  async forAgent(coordinatorId, electionId) {
    return (await db
      .prepare(
        `SELECT i.id, i.kind, i.severity, i.status, i.created_at,
                EXISTS (SELECT 1 FROM media m WHERE m.incident_id = i.id) AS has_photo
           FROM incidents i
          WHERE i.coordinator_id = ? AND i.election_id = ?
          ORDER BY i.created_at DESC LIMIT 30`
      )
      .all(coordinatorId, required(electionId, "incidents.forAgent")))
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        severity: row.severity,
        status: row.status,
        hasPhoto: Boolean(row.has_photo),
        createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      }));
  },

  async recent(take = 40, electionId, territory = null) {
    /* Narrowed on the same terms the returns are, because an incident names a
       booth and a room that may not read that booth's figures has no business
       reading what happened at it either. */
    const ground = within(territory, "i.unit_code");
    return (await db
      .prepare(
        `SELECT i.*, COALESCE(u.name, c.name) AS reporter
           FROM incidents i
           LEFT JOIN users u ON u.id = i.reported_by
           LEFT JOIN coordinators c ON c.id = i.coordinator_id
          WHERE i.election_id = ?${ground.sql}
          ORDER BY i.created_at DESC LIMIT ?`
      )
      .all(required(electionId, "incidents.recent"), ...ground.params, take))
      .map((row) => ({
        id: row.id,
        unitCode: row.unit_code,
        stateCode: row.state_code,
        kind: row.kind,
        severity: row.severity,
        detailSealed: row.detail_sealed,
        status: row.status,
        reporter: row.reporter,
        createdAt: at(row.created_at),
      }));
  },
};

/* ------------------------------------------------------------ unit updates */

export const unitUpdates = {
  async record({ electionId, unitCode, coordinatorId, step, lat = null, lon = null, accuracy = null }) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO unit_updates (id, election_id, unit_code, coordinator_id, step, lat, lon, accuracy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, required(electionId, "unitUpdates.record"), unitCode, coordinatorId, step, lat, lon, accuracy));
    return id;
  },

  /** What one agent has sent in this election, newest first. */
  async forAgent(coordinatorId, electionId) {
    return (await db
      .prepare(
        `SELECT step, created_at FROM unit_updates
          WHERE coordinator_id = ? AND election_id = ?
          ORDER BY created_at DESC LIMIT 100`
      )
      .all(coordinatorId, required(electionId, "unitUpdates.forAgent")))
      .map((row) => ({
        step: row.step,
        at: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      }));
  },

  /**
   * Every agent's updates across a room's ground, newest first.
   *
   * ── THE ROOM'S HALF OF A TABLE THAT ONLY THE AGENT COULD READ ──────────
   * `forAgent` answers "what have I sent today", which is what the agent's own
   * three doors are drawn from. Nothing read this table from the other side,
   * so a night's worth of procedural observations — materials arrived, voting
   * started, counting began, at a named booth, at a known minute — was being
   * recorded by every agent in the country and shown to nobody. The timeline
   * was meanwhile inferring "polling under way" from the first *problem
   * report*, which is the one thing on the night that is not evidence polling
   * started.
   *
   * ── NARROWED THE SAME WAY THE INCIDENTS ARE ────────────────────────────
   * An update names a booth, so a room that may not read that booth's figures
   * has no business reading its procedural record either. Same `within`, same
   * column, same rule.
   *
   * The cap is high because this is a night's procedure rather than a feed:
   * eight steps times the agents on one room's ground, and the timeline buckets
   * them by half-hour rather than listing them. It is one indexed scan over
   * `unit_updates_unit`.
   */
  async recent(electionId, territory = null, take = 4000) {
    const ground = within(territory, "u.unit_code");
    return (await db
      .prepare(
        `SELECT u.unit_code, u.step, u.lat, u.lon, u.accuracy, u.created_at,
                u.coordinator_id, c.name AS reporter
           FROM unit_updates u
           LEFT JOIN coordinators c ON c.id = u.coordinator_id
          WHERE u.election_id = ?${ground.sql}
          ORDER BY u.created_at DESC LIMIT ?`
      )
      .all(required(electionId, "unitUpdates.recent"), ...ground.params, take))
      .map((row) => ({
        unitCode: row.unit_code,
        step: row.step,
        /* A position rides with the update where the agent's phone had one.
           It is what makes an update evidence of *being there* and not only
           of having pressed something. */
        lat: row.lat,
        lon: row.lon,
        accuracy: row.accuracy,
        coordinatorId: row.coordinator_id,
        reporter: row.reporter,
        at: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      }));
  },
};

/* ------------------------------------------------------------------- audit */

export const audit = {
  /**
   * Append-only. There is no update and no delete, deliberately: a log that
   * can be edited is not a log.
   */
  async record({ actorId, actorName, action, subject, meta, ip }) {
    (await db.prepare(
      "INSERT INTO audit (id, actor_id, actor_name, action, subject, meta, ip) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(
      randomUUID(),
      actorId ?? null,
      actorName ?? null,
      action,
      subject ?? null,
      meta ? JSON.stringify(meta) : null,
      ip ?? null
    ));
  },

  async recent(take = 50) {
    return (await db
      .prepare("SELECT * FROM audit ORDER BY created_at DESC LIMIT ?")
      .all(take))
      .map(toAudit);
  },

  /**
   * A page of the trail, optionally narrowed to one kind of action.
   *
   * ── WHY THIS IS OFFSET PAGING AND NOT A CURSOR ──────────────────────────
   * A cursor is the right answer for a feed somebody scrolls forever, and the
   * wrong answer here: an administrator reading an audit trail is looking for
   * a particular evening, and wants to be able to say "page four" out loud to
   * the person sitting next to them and have them land on the same rows. The
   * table is append-only and ordered by a timestamp that never changes, so
   * the drift a cursor exists to prevent cannot happen — new rows arrive at
   * the front and push nothing past a boundary that has already been read.
   *
   * The filter is a whole-value match against a column the product writes and
   * a person only ever picks from a list. It is still bound as a parameter
   * rather than interpolated, because "only the product writes it" is a claim
   * about today and a placeholder is true forever.
   */
  async page({ take = 50, skip = 0, action = null } = {}) {
    const limit = Math.min(Math.max(1, take), 200);
    const offset = Math.max(0, skip);

    const rows = action
      ? await db
          .prepare(
            "SELECT * FROM audit WHERE action = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
          )
          .all(action, limit, offset)
      : await db
          .prepare("SELECT * FROM audit ORDER BY created_at DESC LIMIT ? OFFSET ?")
          .all(limit, offset);

    const total = action
      ? (await db.prepare("SELECT COUNT(*)::int AS n FROM audit WHERE action = ?").get(action))?.n
      : (await db.prepare("SELECT COUNT(*)::int AS n FROM audit").get())?.n;

    return { rows: rows.map(toAudit), total: Number(total ?? 0), skip: offset, take: limit };
  },

  /**
   * Every kind of action the trail holds, commonest first, with a count.
   *
   * Read off the table rather than listed in the source. A hard-coded list of
   * action names is a list that goes stale the first time somebody adds a
   * `log()` call, and the failure is silent: the filter simply never offers
   * the one action the person is looking for.
   */
  async actions() {
    return (await db
      .prepare(
        `SELECT action, COUNT(*)::int AS n,
                MAX(created_at) AS last_at
           FROM audit
          GROUP BY action
          ORDER BY n DESC, action`
      )
      .all())
      .map((row) => ({
        action: row.action,
        count: Number(row.n),
        lastAt: row.last_at ? at(row.last_at) : null,
      }));
  },

  /**
   * The shape of the trail over the last day or two, by the hour.
   *
   * ── A QUESTION NO PAGE OF THE TRAIL CAN ANSWER ──────────────────────────
   * The trail is fifty perfectly precise lines a page, and the thing most
   * often asked of it is not on any page: "was there a burst of activity
   * around the time that figure changed?" That is a shape, and fifty
   * timestamps read one at a time is not a shape — it is the raw material for
   * one, assembled in somebody's head, badly, at 2am.
   *
   * Bucketed in the database rather than in the page, because the alternative
   * is fetching every row of an append-only table that only ever grows in
   * order to count them in JavaScript. On the second election that is a
   * hundred thousand rows crossing a network to produce forty integers.
   *
   * ── EMPTY HOURS ARE FILLED IN HERE, NOT DRAWN AS GAPS ───────────────────
   * `GROUP BY` returns nothing for an hour in which nothing happened, and a
   * chart drawn straight off that silently closes the gap: four busy hours
   * either side of a dead one render as five adjacent busy bars. The dead
   * hour is frequently the entire finding — it is what a broken webhook looks
   * like — so every hour in the window is emitted, with a zero where the
   * database had no row at all.
   */
  async activity(hours = 36) {
    const span = Math.min(Math.max(1, hours), 168);

    const rows = await db
      .prepare(
        `SELECT DATE_TRUNC('hour', created_at) AS hour, COUNT(*)::int AS n
           FROM audit
          WHERE created_at > now() - MAKE_INTERVAL(hours => ?)
          GROUP BY 1
          ORDER BY 1`
      )
      .all(span);

    const counted = new Map(
      rows.map((row) => [at(row.hour).toISOString().slice(0, 13), Number(row.n)])
    );

    /* Walked backwards from the current hour so the last bucket is always
       "now" and the chart's right edge means the same thing on every load. */
    const now = new Date();
    now.setUTCMinutes(0, 0, 0);

    const buckets = [];
    for (let index = span - 1; index >= 0; index -= 1) {
      const at = new Date(now.getTime() - index * 3600_000);
      const key = at.toISOString().slice(0, 13);
      buckets.push({
        at,
        /* Lagos time, like every other clock in this product, because the
           person reading it is in Lagos and the server is not. */
        label: new Intl.DateTimeFormat("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: "Africa/Lagos",
        }).format(at),
        value: counted.get(key) ?? 0,
      });
    }

    return buckets;
  },
};

const toAudit = (row) => ({
  ...row,
  actorId: row.actor_id ?? null,
  actorName: row.actor_name ?? null,
  meta: row.meta ? JSON.parse(row.meta) : null,
  createdAt: at(row.created_at),
});

/* --------------------------------------------------------------- broadcast */

/**
 * The broadcast desk's queue.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ONE JOURNEY, WHATEVER THE THING IS
 *
 *  Every item on this desk — a ticker line, a lower third, a breaking banner,
 *  a full-frame graphic, a map, a social post, a programme in the running
 *  order, a viral claim, a clearance saying a state's figures may be read out
 *  — moves through the same five states:
 *
 *      DRAFT ──▶ REVIEW ──▶ CLEARED ──▶ ON_AIR ──▶ OFF_AIR
 *                  │
 *                  └──▶ REJECTED
 *
 *  ── AND THE PERSON WHO WROTE IT MAY NOT BE THE PERSON WHO CLEARS IT ──────
 *  The same rule the count already lives under: `results:verify` is held by
 *  somebody other than the filer, because a check you perform on your own
 *  work is not a check. It is enforced in the action rather than here — see
 *  app/broadcast/actions.js — but this table carries both names so the audit
 *  can prove it held.
 * ══════════════════════════════════════════════════════════════════════════
 */
export const broadcastItems = {
  async create(values) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO broadcast_items
         (id, election_id, kind, state, race, scope, title, body, payload,
          platforms, verdict, scheduled_for, created_by, created_name, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      required(values.electionId, "broadcastItems.create"),
      values.kind,
      values.state ?? "DRAFT",
      values.race ?? null,
      values.scope ?? null,
      values.title,
      values.body ?? null,
      values.payload ? JSON.stringify(values.payload) : null,
      values.platforms?.length ? JSON.stringify(values.platforms) : null,
      values.verdict ?? null,
      values.scheduledFor ?? null,
      values.createdBy ?? null,
      values.createdName ?? null,
      values.note ?? null
    ));
    invalidate(WIRE);
    return id;
  },

  async get(id) {
    return toBroadcastItem(
      await db.prepare("SELECT * FROM broadcast_items WHERE id = ?").get(id)
    );
  },

  /**
   * The whole desk for one project, newest first.
   *
   * Deliberately one query rather than one per surface. The room draws
   * fourteen surfaces off this list and every one of them is a filter over
   * the same few hundred rows; fourteen queries would be fourteen round trips
   * to answer a question the first one already answered.
   */
  async all(electionId, take = 400) {
    if (!electionId) return [];
    return (await db
      .prepare(
        `SELECT * FROM broadcast_items
          WHERE election_id = ?
          ORDER BY created_at DESC
          LIMIT ?`
      )
      .all(electionId, take))
      .map(toBroadcastItem);
  },

  /**
   * The public wire: everything that is out right now, newest first.
   *
   * On air only. A post taken off air has been withdrawn, and the public page
   * is the one place this product fully controls — so it stops showing it,
   * even though the copies already on the platforms stay where they are.
   *
   * ── IT ASKED FOR SOCIAL POSTS AND ONLY SOCIAL POSTS ────────────────────
   * Which meant that on a night where the desk ran a programme and put two
   * breaking straps out, the one address the organisation had pinned to every
   * profile said "nothing has been published yet" — correctly, by its own
   * reading, and uselessly. The kinds that belong at a public address are
   * named once in lib/broadcast.js (PUBLIC_KINDS) and read from there.
   *
   * ── AND IT ORDERED BY A COLUMN THAT CAN BE NULL ────────────────────────
   * `aired_at` is set by the move to air, so a row created straight into
   * ON_AIR — which is how a programme is opened — has a window where it is on
   * air with no aired stamp, and NULLS LAST filed it below everything. The
   * fallback to `created_at` keeps the newest thing at the top whichever way
   * it got there.
   */
  async live(electionId, take = 60) {
    if (!electionId) return [];
    const kinds = PUBLIC_KINDS.map(() => "?").join(", ");
    return (await db
      .prepare(
        `SELECT * FROM broadcast_items
          WHERE election_id = ? AND state = 'ON_AIR' AND kind IN (${kinds})
          ORDER BY COALESCE(aired_at, created_at) DESC
          LIMIT ?`
      )
      .all(electionId, ...PUBLIC_KINDS, take))
      .map(toBroadcastItem);
  },

  /**
   * Move an item along, stamping whoever moved it.
   *
   * The timestamps are set by the state being entered rather than by the
   * caller: `aired_at` is what "on air" means, and a caller free to set it
   * separately is a caller free to produce a row that says it went out and
   * carries no time.
   */
  async setState(id, state, { actorId = null, actorName = null, note = null, from = null } = {}) {
    /* ── THE SET CLAUSE IS BUILT, NOT BRANCHED IN SQL ────────────────────
       This was one statement with `CASE WHEN ? THEN ...` per column, which
       reads well and does not survive Postgres: a bare placeholder inside a
       CASE has no inferred type and the server refuses it. Assembling the
       columns here is plainer anyway, and it keeps the rule that matters —
       a timestamp is set by the state being *entered*, never by the caller,
       so there is no path that records something as having gone out with no
       time on it. */
    const set = ["state = ?", "note = COALESCE(?, note)", "updated_at = now()"];
    const params = [state, note];

    if (state === "CLEARED" || state === "REJECTED") {
      set.push("cleared_by = ?", "cleared_name = ?", "cleared_at = now()");
      params.push(actorId, actorName);
    }
    if (state === "ON_AIR") set.push("aired_at = now()");
    if (state === "OFF_AIR") set.push("ended_at = now()");

    /* ── ONLY ONE PRESS CAN WIN ─────────────────────────────────────────
       With `from`, the row moves only if it is still where the caller saw
       it. Two editors pressing Publish on the same post in the same second
       both read CLEARED; without this both would move it and both would
       send it, and the platforms would carry the result twice. With it, the
       second finds nothing to move and is told so. Returns whether this call
       made the move. */
    const where = from ? "WHERE id = ? AND state = ?" : "WHERE id = ?";
    const moved = await db
      .prepare(`UPDATE broadcast_items SET ${set.join(", ")} ${where} RETURNING id`)
      .get(...params, id, ...(from ? [from] : []));
    if (moved) invalidate(WIRE);
    return Boolean(moved);
  },

  /**
   * Hold an item for sending, for up to two minutes: exactly one caller gets
   * it, and it frees itself if that caller dies half way. Decided entirely by
   * the database's own clock, so no timestamp is carried through JavaScript.
   */
  async claim(id) {
    const row = await db
      .prepare(
        `UPDATE broadcast_items SET sending_until = now() + interval '2 minutes'
          WHERE id = ? AND (sending_until IS NULL OR sending_until < now())
          RETURNING id`
      )
      .get(id);
    return Boolean(row);
  },

  async release(id) {
    (await db.prepare(`UPDATE broadcast_items SET sending_until = NULL WHERE id = ?`).run(id));
  },

  /** Edit a draft. Only ever a draft: see the action for why. */
  async update(id, values) {
    (await db.prepare(
      `UPDATE broadcast_items
          SET title = COALESCE(?, title),
              body = COALESCE(?, body),
              payload = COALESCE(?, payload),
              platforms = COALESCE(?, platforms),
              scheduled_for = COALESCE(?, scheduled_for),
              updated_at = now()
        WHERE id = ?`
    ).run(
      values.title ?? null,
      values.body ?? null,
      values.payload ? JSON.stringify(values.payload) : null,
      values.platforms ? JSON.stringify(values.platforms) : null,
      values.scheduledFor ?? null,
      id
    ));
    invalidate(WIRE);
  },

  async remove(id) {
    (await db.prepare("DELETE FROM broadcast_items WHERE id = ?").run(id));
    invalidate(WIRE);
  },
};

/**
 * What each platform did with each post. Append-only: see the table.
 */
export const broadcastDispatches = {
  async record(values) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO broadcast_dispatches
         (id, item_id, election_id, platform, status, remote_id, remote_url, error, note, by_id, by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      required(values.itemId, "broadcastDispatches.record"),
      required(values.electionId, "broadcastDispatches.record"),
      values.platform,
      values.status,
      values.remoteId ?? null,
      values.remoteUrl ?? null,
      values.error ?? null,
      values.note ?? null,
      values.byId ?? null,
      values.byName ?? null
    ));
    invalidate(WIRE);
    return id;
  },

  /** Every attempt for one project, oldest first, so the last one per platform wins. */
  async all(electionId, take = 2000) {
    if (!electionId) return [];
    return (await db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM broadcast_dispatches
            WHERE election_id = ?
            ORDER BY created_at DESC
            LIMIT ?
         ) recent ORDER BY created_at ASC`
      )
      .all(electionId, take))
      .map(toDispatch);
  },

  async forItem(itemId) {
    return (await db
      .prepare(`SELECT * FROM broadcast_dispatches WHERE item_id = ? ORDER BY created_at ASC`)
      .all(itemId))
      .map(toDispatch);
  },
};

/* ─────────────────────────────────────────────────────── the public wire ──

   ══════════════════════════════════════════════════════════════════════════
    THE ONLY PAGES A MILLION PEOPLE CAN OPEN AT ONCE

    Every board in this product is behind a sign-in. The live wire is not:
    /live/p/<project>, /live/<post> and the card picture are the addresses
    every published post links to, so a post that travels sends its whole
    audience here in the same few minutes, with no session to slow them down.

    Read straight from the database, that was one round of queries per
    visitor: a million visitors, a million identical questions, for an answer
    that changes when an editor presses a button and not when somebody looks.

    So the public pages read through here. The first visitor in a window pays
    for the query and everybody else on the instance is handed the same
    answer — the same single-flight store the results board uses, so an
    expiry under load is one query and not a stampede (see lib/cache.js).
   ══════════════════════════════════════════════════════════════════════════

   ── TAKING A POST OFF AIR STILL WORKS ─────────────────────────────────────
   Every write to broadcast_items or broadcast_dispatches above clears the
   whole wire on the instance that made it. Other instances find out when
   their copy runs out: at most WIRE_WINDOW's ttl plus its stale allowance,
   fifteen seconds. The desk is never served from here — it reads the tables
   directly, so an editor always sees what is true this second.

   ── A MISS IS NOT KEPT ────────────────────────────────────────────────────
   An address that matches nothing is asked about again next time, so a run
   of made-up addresses cannot fill the store and push the results board's
   answers out of it. Concurrent asks for the same miss still share one
   query; it is only not remembered afterwards.

   ── WHAT COMES BACK IS SHARED ─────────────────────────────────────────────
   Every visitor on the instance gets the same objects. Read them; copy before
   changing anything. */
const WIRE = "wire|";
const WIRE_WINDOW = { ttlMs: 5000, staleMs: 10000 };

async function wireRead(key, produce, keep = (value) => value != null) {
  const value = await cached(WIRE + key, produce, WIRE_WINDOW);
  if (!keep(value)) forget(WIRE + key);
  return value;
}

export const publicWire = {
  /** One post, whatever its state; the caller decides whether it may be shown. */
  item(id) {
    return wireRead(`item|${id}|`, () => broadcastItems.get(id));
  },
  /** What is on air for one project, newest first. */
  live(electionId) {
    if (!electionId) return Promise.resolve([]);
    return wireRead(`live|${electionId}|`, () => broadcastItems.live(electionId), () => true);
  },
  /** Where each of a project's posts went. */
  dispatches(electionId) {
    if (!electionId) return Promise.resolve([]);
    return wireRead(`sent|${electionId}|`, () => broadcastDispatches.all(electionId), () => true);
  },
  /** Where one post went. */
  dispatchesFor(itemId) {
    return wireRead(`sentfor|${itemId}|`, () => broadcastDispatches.forItem(itemId), () => true);
  },
};

/**
 * The candidates on a ballot, with their portraits. See the table.
 */
export const contestants = {
  async all(electionId, race) {
    if (!electionId || !race) return [];
    return (await db
      .prepare(`SELECT * FROM contestants WHERE election_id = ? AND race = ? ORDER BY party`)
      .all(electionId, race))
      .map(toContestant);
  },

  async save({ electionId, race, party, name, runningMate = null, photo = undefined, by = null }) {
    const existing = await db
      .prepare(`SELECT id, photo FROM contestants WHERE election_id = ? AND race = ? AND party = ?`)
      .get(electionId, race, party);
    if (existing) {
      (await db.prepare(
        `UPDATE contestants
            SET name = ?, running_mate = ?, photo = ?, updated_by = ?, updated_at = now()
          WHERE id = ?`
      ).run(name, runningMate, photo === undefined ? existing.photo : photo, by, existing.id));
      return existing.id;
    }
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO contestants (id, election_id, race, party, name, running_mate, photo, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, electionId, race, party, name, runningMate, photo ?? null, by));
    return id;
  },

  async remove(electionId, race, party) {
    (await db
      .prepare(`DELETE FROM contestants WHERE election_id = ? AND race = ? AND party = ?`)
      .run(electionId, race, party));
  },
};

function toContestant(row) {
  return {
    id: row.id,
    race: row.race,
    party: row.party,
    name: row.name,
    runningMate: row.running_mate,
    photo: row.photo,
  };
}

function toDispatch(row) {
  return {
    id: row.id,
    itemId: row.item_id,
    platform: row.platform,
    status: row.status,
    remoteId: row.remote_id,
    remoteUrl: row.remote_url,
    error: row.error,
    note: row.note,
    byName: row.by_name,
    /* The driver hands back a Date already; appending "Z" to one, as older
       mappers here do, shifts it by the server's own timezone. */
    at: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

function toBroadcastItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    electionId: row.election_id,
    kind: row.kind,
    state: row.state,
    race: row.race,
    scope: row.scope,
    title: row.title,
    body: row.body,
    payload: row.payload ? JSON.parse(row.payload) : null,
    platforms: row.platforms ? JSON.parse(row.platforms) : [],
    verdict: row.verdict,
    scheduledFor: row.scheduled_for ? at(row.scheduled_for) : null,
    createdBy: row.created_by,
    createdName: row.created_name,
    clearedBy: row.cleared_by,
    clearedName: row.cleared_name,
    clearedAt: row.cleared_at ? at(row.cleared_at) : null,
    airedAt: row.aired_at ? at(row.aired_at) : null,
    endedAt: row.ended_at ? at(row.ended_at) : null,
    note: row.note,
    createdAt: at(row.created_at),
    updatedAt: row.updated_at ? at(row.updated_at) : null,
  };
}

/**
 * WhatsApp.
 *
 * ── WHY THE PHONE NUMBER IS THE HARD PART ──────────────────────────────────
 * Everything else here is ordinary chat storage. The number is not. A table
 * of who filed a result from which booth, in the clear, is a targeting list,
 * and the people on it are agents standing in schoolyards. So the number is
 * sealed at rest and looked up by blind index, and the desk sees the last
 * four digits, which is enough to recognise somebody and useless to anyone
 * who steals the file.
 * ───────────────────────────────────────────────────────────────────────────
 */
export const whatsapp = {
  /** Find by number, or create on first contact. Never decrypts to search. */
  async contactFor(phone, displayName = null) {
    /* ── ONE NUMBER, ONE SHAPE ────────────────────────────────────────────
       The index is a keyed hash, so it only finds anything if the number
       hashed is always written the same way. WhatsApp sends 2348031234567,
       a person types +234 803 123 4567, a spreadsheet exports 08031234567.
       Hashing those raw produced three contacts for one coordinator, three
       message threads, and a desk with no way of knowing they were one
       person. */
    const number = normalisePhone(phone) ?? String(phone ?? "");
    const index = blindIndex(number);
    const found = (await db.prepare("SELECT * FROM wa_contacts WHERE phone_index = ?").get(index));

    if (found) {
      (await db.prepare(
        `UPDATE wa_contacts SET last_seen = now(),
           message_count = message_count + 1,
           display_name = COALESCE(?, display_name)
         WHERE id = ?`
      ).run(displayName, found.id));
      return shapeContact({ ...found, message_count: found.message_count + 1 });
    }

    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO wa_contacts (id, phone_sealed, phone_index, phone_tail, display_name, message_count)
       VALUES (?, ?, ?, ?, ?, 1)`
    ).run(id, seal(number), index, phoneTail(number), displayName));

    return shapeContact((await db.prepare("SELECT * FROM wa_contacts WHERE id = ?").get(id)));
  },

  /** Tie a chat identity to a real account and its booth. */
  async claim(contactId, { userId = null, coordinatorId = null, unitCode, stateCode }) {
    (await db.prepare(
      `UPDATE wa_contacts SET user_id = ?, coordinator_id = ?, unit_code = ?, state_code = ?, status = 'VERIFIED'
       WHERE id = ?`
    ).run(userId ?? null, coordinatorId ?? null, unitCode ?? null, stateCode ?? null, contactId));
  },

  async block(contactId) {
    (await db.prepare("UPDATE wa_contacts SET status = 'BLOCKED' WHERE id = ?").run(contactId));
  },

  async contacts(take = 100) {
    return (await db
      .prepare("SELECT * FROM wa_contacts ORDER BY last_seen DESC LIMIT ?")
      .all(take))
      .map(shapeContact);
  },

  async contact(id) {
    const row = (await db.prepare("SELECT * FROM wa_contacts WHERE id = ?").get(id));
    return row ? shapeContact(row) : null;
  },

  /**
   * Record a message. `waId` is the provider's own identifier and is unique,
   * so a webhook redelivery, which Meta does routinely, writes nothing twice
   * rather than doubling a booth's traffic on the desk.
   */
  async record({ waId = null, contactId, direction, kind = "text", body = null, mediaId = null, step = null, status = "RECEIVED" }) {
    const id = randomUUID();
    /* RETURNING is how a duplicate is told apart from a new message: the
       statement runner reports no count of rows changed, so this used to read
       `.changes` off a promise and returned null every time. A row back means
       it was written; nothing back means Meta delivered it before. */
    const written = await db
      .prepare(
        /* A webhook redelivery must write nothing twice. `wa_id` is the
           provider's own id and is unique, so the conflict clause is what
           makes a repeat delivery a no-op rather than a duplicate message in
           the thread. */
        `INSERT INTO wa_messages (id, wa_id, contact_id, direction, kind, body_sealed, media_id, step, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (wa_id) DO NOTHING
         RETURNING id`
      )
      .get(id, waId, contactId, direction, kind, seal(body), mediaId, step, status);

    return written?.id ?? null;
  },

  /**
   * What became of a reply once the webhook tried to send it: SENT when Meta
   * accepted it, FAILED when Meta refused it or could not be reached. Without
   * this every reply stayed QUEUED for ever, and the admin screen, which reads
   * QUEUED as "the token has expired", was red even while replies arrived.
   * Only a reply still QUEUED is changed, so a redelivered webhook cannot turn
   * a SENT reply back into a FAILED one.
   */
  async markReply(id, status) {
    if (!id || (status !== "SENT" && status !== "FAILED")) return;
    (await db
      .prepare("UPDATE wa_messages SET status = ? WHERE id = ? AND direction = 'OUT' AND status = 'QUEUED'")
      .run(status, id));
  },

  async thread(contactId, take = 60) {
    return (await db
      .prepare("SELECT * FROM wa_messages WHERE contact_id = ? ORDER BY created_at DESC, seq DESC LIMIT ?")
      .all(contactId, take))
      .map(shapeMessage)
      .reverse();
  },

  async recent(take = 60) {
    return (await db
      .prepare(
        `SELECT m.*, c.phone_tail, c.display_name, c.unit_code, c.status AS contact_status
         FROM wa_messages m JOIN wa_contacts c ON c.id = m.contact_id
         ORDER BY m.created_at DESC, m.seq DESC LIMIT ?`
      )
      .all(take))
      .map((row) => ({
        ...shapeMessage(row),
        tail: row.phone_tail,
        name: row.display_name,
        unitCode: row.unit_code,
        contactStatus: row.contact_status,
      }));
  },

  /* ------------------------------------------------------- conversations */
  async session(contactId) {
    const row = (await db.prepare("SELECT * FROM wa_sessions WHERE contact_id = ?").get(contactId));
    if (!row) return null;
    return { ...row, draft: JSON.parse(row.draft), contactId: row.contact_id };
  },

  async saveSession(contactId, step, draft, attempts = 0) {
    (await db.prepare(
      `INSERT INTO wa_sessions (contact_id, step, draft, attempts)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(contact_id) DO UPDATE SET
         step = excluded.step, draft = excluded.draft,
         attempts = excluded.attempts, updated_at = now()`
    ).run(contactId, step, JSON.stringify(draft), attempts));
  },

  async endSession(contactId) {
    (await db.prepare("DELETE FROM wa_sessions WHERE contact_id = ?").run(contactId));
  },

  async openSessions() {
    return (await db
      .prepare(
        `SELECT s.*, c.phone_tail, c.display_name, c.unit_code
         FROM wa_sessions s JOIN wa_contacts c ON c.id = s.contact_id
         ORDER BY s.updated_at DESC`
      )
      .all())
      .map((row) => ({
        contactId: row.contact_id,
        step: row.step,
        draft: JSON.parse(row.draft),
        updatedAt: new Date(row.updated_at),
        tail: row.phone_tail,
        name: row.display_name,
        unitCode: row.unit_code,
      }));
  },

  /** Counts for the desk header. One query rather than five round trips. */
  async summary() {
    const row = (await db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM wa_contacts) AS contacts,
           (SELECT COUNT(*) FROM wa_contacts WHERE status = 'VERIFIED') AS verified,
           (SELECT COUNT(*) FROM wa_contacts WHERE status = 'BLOCKED') AS blocked,
           (SELECT COUNT(*) FROM wa_messages) AS messages,
           (SELECT COUNT(*) FROM wa_messages WHERE direction = 'IN') AS inbound,
           (SELECT COUNT(*) FROM wa_messages WHERE kind = 'image') AS images,
           (SELECT COUNT(*) FROM wa_sessions) AS open,
           (SELECT COUNT(*) FROM wa_messages WHERE step = 'DONE') AS filed`
      )
      .get());
    return row ?? {};
  },
};

function shapeContact(row) {
  return {
    id: row.id,
    /* The number itself is never shaped out. A caller that genuinely needs it,
       and there is exactly one, unseals it deliberately. */
    tail: row.phone_tail,
    name: row.display_name,
    userId: row.user_id,
    coordinatorId: row.coordinator_id ?? null,
    unitCode: row.unit_code,
    stateCode: row.state_code,
    status: row.status,
    firstSeen: new Date(row.first_seen),
    lastSeen: new Date(row.last_seen),
    messageCount: row.message_count,
  };
}

/** The one place a number is deliberately revealed, for an operator who asked. */
export async function revealPhone(contactId) {
  const row = (await db.prepare("SELECT phone_sealed FROM wa_contacts WHERE id = ?").get(contactId));
  return row ? unseal(row.phone_sealed) : null;
}

function shapeMessage(row) {
  return {
    id: row.id,
    contactId: row.contact_id,
    direction: row.direction,
    kind: row.kind,
    body: unseal(row.body_sealed),
    mediaId: row.media_id,
    step: row.step,
    status: row.status,
    createdAt: new Date(row.created_at),
  };
}

/**
 * The polling unit registry, and where coordinators are.
 *
 * Units are written as their first return arrives, so the registry is a record
 * of what has actually reported rather than a preloaded list of everywhere
 * that might. `INSERT ... ON CONFLICT` because a unit reporting twice is an
 * amendment, not a second unit.
 */
export const units = {
  /**
   * Record a polling unit, or update what we know about one.
   *
   * ── THE KEY IS (ELECTION, CODE), AND IT ALWAYS WAS ─────────────────────
   * This upsert named `ON CONFLICT(code)` for a table whose primary key is
   * the pair. Postgres does not fall back and does not warn: it refuses the
   * statement outright with "no unique or exclusion constraint matching the
   * ON CONFLICT specification", which is why registering a unit failed every
   * single time it was attempted, from every channel.
   *
   * The mismatch came from this file's own CREATE TABLE declaring `code TEXT
   * PRIMARY KEY` while prisma/migrations built the same table keyed by the
   * pair — two owners of one schema, and the application believing the half
   * it wrote. The conflict target now names what the database actually has.
   */
  async register({ electionId, code, name, wardName, lgaName, stateName, registered, repName, lat, lon, source = "WHATSAPP" }) {
    /* The address is read off the code rather than taken from the caller. A
       later update that carries only a position must not have to restate the
       hierarchy, and an upsert evaluates its INSERT values before it ever
       reaches the conflict clause, so a partial call with no state would fail
       the NOT NULL on the way in. Deriving it here means every call is
       complete by construction. */
    const at = parseUnitCode(code);
    if (!at) return false;

    (await db.prepare(
      `INSERT INTO polling_units
         (election_id, code, state_code, lga_code, ward_code, unit_no, name, ward_name, lga_name,
          state_name, registered, rep_name, lat, lon, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(election_id, code) DO UPDATE SET
         last_seen  = now(),
         name       = COALESCE(excluded.name, polling_units.name),
         ward_name  = COALESCE(excluded.ward_name, polling_units.ward_name),
         lga_name   = COALESCE(excluded.lga_name, polling_units.lga_name),
         state_name = COALESCE(excluded.state_name, polling_units.state_name),
         registered = COALESCE(excluded.registered, polling_units.registered),
         rep_name   = COALESCE(excluded.rep_name, polling_units.rep_name),
         lat        = COALESCE(excluded.lat, polling_units.lat),
         lon        = COALESCE(excluded.lon, polling_units.lon)`
    ).run(
      /* The column is NOT NULL with a default pointing at the 2023 project, a
         bridge left for the writers that predate elections. Naming it here is
         what stops a booth discovered during one contest being filed under
         another; the default stays for whatever still has not been updated. */
      required(electionId, "units.register"),
      at.code, at.stateCode ?? at.stateNumber, at.lgaCode, at.wardCode, at.unitNo,
      name ?? null, wardName ?? null, lgaName ?? null, stateName ?? at.stateName ?? null,
      registered ?? null, repName ?? null, lat ?? null, lon ?? null, source
    ));

    return true;
  },

  /**
   * Every registered unit with whatever has been filed against it.
   *
   * One query with a join rather than a query per unit: the tree is built in
   * one pass over this, and a per-unit lookup at 176,623 units is the kind of
   * thing that works perfectly in a demo and falls over on the night.
   */
  async all(electionId, race, territory = null) {
    /* ── THE JOIN IS SCOPED, AND IT HAS TO BE ─────────────────────────────
       This used to join on the unit code alone. With one project and one
       contest that was merely lucky; with a project holding several contests it
       returns five rows per booth and the tree counts each of them as a booth
       that has reported, so coverage passes 100% and keeps going. The
       registry itself stays unscoped on purpose — a polling unit is a place,
       and a place does not belong to an election — but what has been *filed*
       against it always belongs to exactly one contest in one project. */
    return (await db
      .prepare(
        `SELECT p.*, r.registered AS r_registered, r.accredited, r.rejected, r.votes,
                r.status, r.submitted_at, r.source AS r_source, r.rep_name AS r_rep
           FROM polling_units p
           LEFT JOIN results r
             ON r.unit_code = p.code AND r.election_id = ? AND r.race = ?
          WHERE 1 = 1${within(territory, "p.code").sql}
          ORDER BY p.code`
      )
      .all(
        required(electionId, "units.all"),
        requiredRace(race, "units.all"),
        ...within(territory, "p.code").params
      ))
      .map((row) => ({
        code: row.code,
        name: row.name,
        wardName: row.ward_name,
        lgaName: row.lga_name,
        stateName: row.state_name,
        repName: row.r_rep ?? row.rep_name,
        lat: row.lat,
        lon: row.lon,
        source: row.r_source ?? row.source,
        reported: Boolean(row.submitted_at),
        status: row.status ?? null,
        registered: row.r_registered ?? row.registered ?? 0,
        accredited: row.accredited ?? 0,
        rejected: row.rejected ?? 0,
        votes: voteArray(row.votes),
        at: row.submitted_at ? new Date(row.submitted_at) : null,
      }));
  },

  /** One unit, or null. Used to work out how far a coordinator is from theirs. */
  async at(code) {
    const row = (await db.prepare("SELECT * FROM polling_units WHERE code = ?").get(code));
    if (!row) return null;
    return {
      code: row.code,
      name: row.name,
      stateName: row.state_name,
      registered: row.registered,
      repName: row.rep_name,
      lat: row.lat,
      lon: row.lon,
    };
  },

  async count(electionId) {
    /* Scoped when a project is named, because the registry is keyed by the
       pair: the 2023 project's 176,623 units are not this project's, and a
       coverage figure built by dividing this project's returns by that count
       would be wrong by three orders of magnitude. */
    return electionId
      ? (await db.prepare("SELECT COUNT(*) AS n FROM polling_units WHERE election_id = ?").get(electionId))?.n ?? 0
      : (await db.prepare("SELECT COUNT(*) AS n FROM polling_units").get())?.n ?? 0;
  },

  async reported(electionId, race) {
    return (
      (await db
        .prepare(
          `SELECT COUNT(*) AS n FROM polling_units p
             JOIN results r ON r.unit_code = p.code
            WHERE r.election_id = ? AND r.race = ?`
        )
        .get(required(electionId, "units.reported"), requiredRace(race, "units.reported")))?.n ?? 0
    );
  },
};

/**
 * A return's votes as an array in party order.
 *
 * Rows are stored keyed by party. Anything summing them needs a positional
 * array, and doing that conversion in one place means a row written in either
 * shape reads the same way everywhere, rather than each caller inventing its
 * own guess.
 */
function voteArray(stored) {
  if (!stored) return [];
  let parsed;
  try {
    parsed = typeof stored === "string" ? JSON.parse(stored) : stored;
  } catch {
    return [];
  }
  if (Array.isArray(parsed)) return parsed;

  /* ── A VOTE FOR A PARTY WITH NO COLOUR IS STILL A VOTE ──────────────────
     The four drawn parties are read off by name; everything else lands in the
     bucket at the end rather than being dropped on the floor. This mattered
     the moment a return could carry a party outside the national four — a
     governorship fought between APC, PDP and SDP would have had its third
     candidate silently deleted from every map and every total, and the only
     visible symptom would have been shares that did not add up. */
  const drawn = [...parties, others];
  const row = drawn.map((party) => parsed[party.id] ?? 0);
  const known = new Set(drawn.map((party) => party.id));

  for (const [id, count] of Object.entries(parsed)) {
    if (!known.has(id)) row[drawn.length - 1] += Number(count) || 0;
  }

  return row;
}

/** Where coordinators are, over time. */
export const positions = {
  async record({ contactId, unitCode = null, lat, lon, accuracy = null, label = null, distance = null }) {
    const id = randomUUID();
    (await db.prepare(
      `INSERT INTO wa_positions (id, contact_id, unit_code, lat, lon, accuracy, label, distance_m)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, contactId, unitCode, lat, lon, accuracy, label, distance));
    return id;
  },

  /**
   * The newest fix per contact.
   *
   * A window function rather than a group-by-max: grouping by contact and
   * taking max(created_at) gives the right timestamp attached to an arbitrary
   * row's coordinates, which is a bug that only shows up once somebody has
   * moved, and then puts them in the wrong place.
   */
  async latest() {
    return (await db
      .prepare(
        `SELECT * FROM (
           SELECT p.*, c.display_name, c.phone_tail, c.unit_code AS contact_unit,
                  ROW_NUMBER() OVER (PARTITION BY p.contact_id ORDER BY p.created_at DESC, p.seq DESC) AS rn
             FROM wa_positions p JOIN wa_contacts c ON c.id = p.contact_id
         ) WHERE rn = 1`
      )
      .all())
      .map((row) => ({
        contactId: row.contact_id,
        unitCode: row.unit_code ?? row.contact_unit,
        name: row.display_name,
        tail: row.phone_tail,
        lat: row.lat,
        lon: row.lon,
        accuracy: row.accuracy,
        label: row.label,
        at: new Date(row.created_at),
      }));
  },

  /** The newest fix from one contact, or null if they have never sent one. */
  async latestFor(contactId) {
    const row = (await db
      .prepare(
        "SELECT * FROM wa_positions WHERE contact_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1"
      )
      .get(contactId));
    if (!row) return null;
    return {
      lat: row.lat,
      lon: row.lon,
      accuracy: row.accuracy,
      distance: row.distance_m,
      at: new Date(row.created_at),
    };
  },

  async trail(contactId, take = 40) {
    return (await db
      .prepare("SELECT * FROM wa_positions WHERE contact_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(contactId, take))
      .map((row) => ({ lat: row.lat, lon: row.lon, at: new Date(row.created_at) }));
  },
};

/** What the reader made of a sheet, kept beside what the agent confirmed. */
export const sheetReads = {
  async record({
    electionId,
    contactId = null,
    userId = null,
    unitCode,
    mediaId = null,
    rawText = null,
    parsed,
    confidence = null,
    reader = null,
    race = null,
    source = "WHATSAPP",
  }) {
    const id = randomUUID();
    /* Throws rather than defaults. A reading that quietly picks a project is
       a reading nobody will ever find again, and it looks exactly like the
       reader not working — which is precisely how this was discovered. */
    const election = required(electionId, "sheetReads.record");

    (await db.prepare(
      `INSERT INTO sheet_reads
         (id, election_id, contact_id, user_id, unit_code, media_id, raw_text, parsed, confidence, reader, race, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      election,
      contactId ?? null,
      userId ?? null,
      unitCode ?? null,
      mediaId ?? null,
      /* Sealed like every other free text: a page of optical output carries
         the whole sheet, names included. Null where a model read it. */
      seal(rawText),
      JSON.stringify(parsed),
      confidence ?? null,
      reader ?? null,
      race ?? null,
      source,
    ));
    return id;
  },

  /** Marked when the agent accepts, with whatever they changed. */
  async accept(id, corrected = null) {
    (await db.prepare("UPDATE sheet_reads SET accepted = 1, corrected = ? WHERE id = ?").run(
      corrected ? JSON.stringify(corrected) : null,
      id
    ));
  },

  async recent(electionId, take = 40) {
    return (await db
      .prepare(
        `SELECT * FROM sheet_reads
          WHERE election_id = ?
          ORDER BY created_at DESC
          LIMIT ?`
      )
      .all(required(electionId, "sheetReads.recent"), take))
      .map(shapeRead);
  },

  /**
   * One reading by id, for holding a filing against what was actually read.
   *
   * Not scoped, deliberately: the caller has an id it was handed moments ago
   * and needs to know whose it is. The election comes back on the row so the
   * caller can refuse a reading from another project — see checkAgainstSheet
   * in app/field/actions.js, which refuses on the account as well.
   */
  async get(id) {
    const row = (await db.prepare("SELECT * FROM sheet_reads WHERE id = ?").get(id));
    return row
      ? {
          ...shapeRead(row),
          electionId: row.election_id ?? null,
          userId: row.user_id ?? null,
          contactId: row.contact_id ?? null,
        }
      : null;
  },

  /** Every reading taken of one booth in one project, newest first. */
  async forUnit(electionId, unitCode, take = 20) {
    return (await db
      .prepare(
        `SELECT * FROM sheet_reads
          WHERE election_id = ? AND unit_code = ?
          ORDER BY created_at DESC
          LIMIT ?`
      )
      .all(required(electionId, "sheetReads.forUnit"), unitCode, take))
      .map(shapeRead);
  },

  async summary(electionId) {
    const election = required(electionId, "sheetReads.summary");

    const row = (await db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(accepted) AS accepted,
                AVG(confidence) AS confidence
           FROM sheet_reads
          WHERE election_id = ?`
      )
      .get(election));
    /* Broken out by reader, because "the reader is at 61%" is meaningless
       when three of them with very different eyesight are pooled into it. */
    const byReader = (await db
      .prepare(
        `SELECT COALESCE(reader, 'unknown') AS reader,
                COUNT(*) AS total,
                SUM(accepted) AS accepted,
                AVG(confidence) AS confidence
           FROM sheet_reads
          WHERE election_id = ?
          GROUP BY COALESCE(reader, 'unknown')
          ORDER BY COUNT(*) DESC`
      )
      .all(election)).map((entry) => ({
        reader: entry.reader,
        total: Number(entry.total ?? 0),
        accepted: Number(entry.accepted ?? 0),
        confidence: entry.confidence,
      }));

    return {
      total: row?.total ?? 0,
      accepted: row?.accepted ?? 0,
      confidence: row?.confidence ?? null,
      byReader,
    };
  },
};

/** One stored reading, in the shape every screen reads it in. */
function shapeRead(row) {
  return {
    id: row.id,
    electionId: row.election_id ?? null,
    unitCode: row.unit_code,
    parsed: row.parsed ? JSON.parse(row.parsed) : null,
    corrected: row.corrected ? JSON.parse(row.corrected) : null,
    confidence: row.confidence,
    reader: row.reader ?? null,
    race: row.race ?? null,
    source: row.source ?? "WHATSAPP",
    accepted: Boolean(row.accepted),
    at: new Date(row.created_at),
  };
}

/* ------------------------------------------------------------- declared */

/**
 * What the commission announced, per place, per election.
 *
 * ── IT IS A SEPARATE STORE ON PURPOSE ──────────────────────────────────────
 * Nothing here is ever written into a result and no result is ever written
 * into here. Two independently sourced figures for the same booths is the only
 * thing a parallel count is for; a writer that let one correct the other would
 * destroy it silently, and the symptom would be a dashboard that always agrees.
 */
export const declared = {
  /**
   * Save an upload.
   *
   * ── ONE PLACE, ONE ROW, AND A RE-UPLOAD REPLACES IT ───────────────────────
   * Collation corrects itself: a ward is announced, disputed, and announced
   * again with different figures. The second announcement is the declared
   * figure, not a second declared figure, so it updates the row rather than
   * adding one. The same rule the results table lives by, for the same reason —
   * two rows for one ward is a total counted twice, and nobody spots it in an
   * aggregate.
   */
  async save({ electionId, race, rows, enteredBy, note = null, source = "UPLOAD" }) {
    const id = required(electionId, "declared.save");
    const contest = requiredRace(race, "declared.save");
    let written = 0;

    for (const row of rows) {
      (await db.prepare(
        `INSERT INTO declared
           (id, election_id, race, level, place_key, state_code, units, registered, accredited,
            rejected, votes, stated_total, total, source, note, entered_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (election_id, race, level, place_key) DO UPDATE SET
           state_code   = excluded.state_code,
           units        = excluded.units,
           registered   = excluded.registered,
           accredited   = excluded.accredited,
           rejected     = excluded.rejected,
           votes        = excluded.votes,
           stated_total = excluded.stated_total,
           total        = excluded.total,
           source       = excluded.source,
           note         = excluded.note,
           entered_by   = excluded.entered_by,
           /* Stamped again, because the useful question about a declared
              figure is when it was last announced, not when the place first
              appeared in somebody's spreadsheet. */
           created_at   = now()`
      ).run(
        randomUUID(),
        id,
        contest,
        row.level,
        row.key,
        row.stateNumber ?? null,
        row.units ?? null,
        row.registered ?? null,
        row.accredited ?? null,
        row.rejected ?? null,
        JSON.stringify(row.votes),
        row.statedTotal ?? null,
        row.total,
        source,
        /* A per-row note wins over the batch's. A CSV upload has one note for
           the whole file and every row shares it; a loader that knows
           something specific about each place — who was declared, on what
           date, whether the figure is unverified — sets it per row, and that
           was being dropped on the floor here in favour of the batch note the
           loader never passed. The batch note stays as the fallback, so every
           existing caller behaves exactly as before. */
        row.note ?? note ?? null,
        enteredBy ?? null
      ));
      written += 1;
    }

    return { written };
  },

  /** Everything declared for one contest in a project, ordered by level. */
  async all(electionId, race, territory = null) {
    const ground = withinDeclared(territory);
    return (await db
      .prepare(
        `SELECT * FROM declared WHERE election_id = ? AND race = ?${ground.sql}
          ORDER BY level, place_key`
      )
      .all(required(electionId, "declared.all"), requiredRace(race, "declared.all"), ...ground.params))
      .map(toDeclared);
  },

  async count(electionId, race, territory = null) {
    const ground = withinDeclared(territory);
    const row = (await db
      .prepare(`SELECT COUNT(*) AS n FROM declared WHERE election_id = ? AND race = ?${ground.sql}`)
      .get(required(electionId, "declared.count"), requiredRace(race, "declared.count"), ...ground.params));
    return Number(row?.n ?? 0);
  },

  /** When the last figure was entered, for "as at" on the dashboard. */
  async lastEntry(electionId, race) {
    const row = (await db
      .prepare(
        `SELECT created_at FROM declared WHERE election_id = ? AND race = ?
          ORDER BY created_at DESC LIMIT 1`
      )
      .get(required(electionId, "declared.lastEntry"), requiredRace(race, "declared.lastEntry")));
    return row?.created_at ? at(row.created_at) : null;
  },

  /** Remove one place's declared figure, for an entry made against the wrong code. */
  async remove({ electionId, race, level, key }) {
    (await db
      .prepare(
        `DELETE FROM declared
          WHERE election_id = ? AND race = ? AND level = ? AND place_key = ?`
      )
      .run(
        required(electionId, "declared.remove"),
        requiredRace(race, "declared.remove"),
        level,
        key
      ));
  },
};

/**
 * The address declared figures are fetched from, one per contest.
 *
 * Kept apart from `declared` because it is not a figure: it is a standing
 * instruction, and removing it must never remove what it already brought in.
 */
export const declaredSources = {
  async forRace(electionId, race) {
    const row = (await db
      .prepare("SELECT * FROM declared_sources WHERE election_id = ? AND race = ?")
      .get(required(electionId, "declaredSources.forRace"), requiredRace(race, "declaredSources.forRace")));
    return toDeclaredSource(row);
  },

  /** Every address not read within `seconds`, oldest reading first. */
  async due(seconds = 120, limit = 6) {
    return (await db
      .prepare(
        `SELECT * FROM declared_sources
          WHERE checked_at IS NULL OR checked_at < now() - (? * interval '1 second')
          ORDER BY checked_at ASC NULLS FIRST LIMIT ?`
      )
      .all(seconds, limit))
      .map(toDeclaredSource);
  },

  /** A new address starts with no fingerprint, so its first reading is always saved. */
  async set({ electionId, race, address, addedBy }) {
    (await db
      .prepare(
        `INSERT INTO declared_sources (election_id, race, address, added_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (election_id, race) DO UPDATE SET
           address = excluded.address, added_by = excluded.added_by, added_at = now(),
           checked_at = NULL, changed_at = NULL, fingerprint = NULL, places = NULL, said = NULL`
      )
      .run(required(electionId, "declaredSources.set"), requiredRace(race, "declaredSources.set"), address, addedBy ?? null));
  },

  async remove(electionId, race) {
    (await db
      .prepare("DELETE FROM declared_sources WHERE election_id = ? AND race = ?")
      .run(required(electionId, "declaredSources.remove"), requiredRace(race, "declaredSources.remove")));
  },

  /** What one reading found. `fingerprint` is only passed when the sheet changed. */
  async record({ electionId, race, said, fingerprint = null, places = null }) {
    (await db
      .prepare(
        `UPDATE declared_sources SET
           checked_at  = now(),
           said        = ?,
           changed_at  = CASE WHEN ?::text IS NULL THEN changed_at ELSE now() END,
           fingerprint = COALESCE(?, fingerprint),
           places      = COALESCE(?, places)
         WHERE election_id = ? AND race = ?`
      )
      .run(said, fingerprint, fingerprint, places, electionId, race));
  },
};

const toDeclaredSource = (row) =>
  row
    ? {
        electionId: row.election_id,
        race: row.race,
        address: row.address,
        addedBy: row.added_by,
        addedAt: row.added_at ? new Date(row.added_at) : null,
        checkedAt: row.checked_at ? new Date(row.checked_at) : null,
        changedAt: row.changed_at ? new Date(row.changed_at) : null,
        fingerprint: row.fingerprint,
        places: row.places,
        said: row.said,
      }
    : null;

const toDeclared = (row) =>
  row && {
    id: row.id,
    level: row.level,
    key: row.place_key,
    stateNumber: row.state_code,
    units: row.units,
    registered: row.registered,
    accredited: row.accredited,
    rejected: row.rejected,
    votes: JSON.parse(row.votes),
    statedTotal: row.stated_total,
    total: row.total,
    source: row.source,
    note: row.note,
    enteredBy: row.entered_by,
    at: row.created_at ? at(row.created_at) : null,
  };
