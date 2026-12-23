/**
 * Which database Poll360 reads and saves in, and where Data Bank is.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  TWO SETTINGS, TWO JOBS
 *
 *  DATABASE_URL           Poll360's own database: every table in `public`,
 *                         every return, WhatsApp message and desk account.
 *                         This is what the app reads and saves in.
 *
 *  DATABANK_DATABASE_URL  Data Bank's database, read and nothing more: the
 *                         `intake` views behind the hub panels on Command
 *                         (lib/intake.js) and the IReV vault (lib/irev/).
 *
 *  ── WHY THIS CHANGED, 23 DECEMBER 2026 ──────────────────────────────────
 *  From September Poll360's tables lived *inside* Data Bank's database,
 *  because the original one (ep-crimson-cake) was full, and setting
 *  DATABANK_DATABASE_URL moved Poll360's saving there too. That meant one
 *  setting did two jobs, and the live site, which never had it, kept writing
 *  to the full database while this machine wrote to Data Bank's.
 *
 *  Poll360 now has a database of its own (ep-still-mode), copied from Data
 *  Bank's `public` schema with scripts/copy-to-new-database.mjs. DATABASE_URL
 *  points at it everywhere, so the live site and this machine save to the same
 *  place, and Data Bank's setting only ever reads Data Bank. The older
 *  databases were copied from, never emptied.
 *
 *  DATABANK_DATABASE_URL is still accepted as Poll360's database when
 *  DATABASE_URL is missing, so a deployment that only ever had that one keeps
 *  working until it is given its own.
 * ══════════════════════════════════════════════════════════════════════════
 */
export function databaseUrl() {
  return process.env.DATABASE_URL?.trim() || process.env.DATABANK_DATABASE_URL?.trim() || undefined;
}

/** Data Bank's database, for reading its published views. Null when not set. */
export function databankUrl() {
  return process.env.DATABANK_DATABASE_URL?.trim() || null;
}

/**
 * An address as the `pg` driver should be handed it.
 *
 * The driver reads `sslmode=require` as full verification of the server's
 * certificate, and has said its next major version will read it as something
 * weaker; until then it prints a long warning on every start. This asks for
 * what the driver already does, by name: no change today, and no quiet
 * loosening when the driver is upgraded. The address in the environment is
 * left as it was written.
 */
export function pgAddress(url) {
  if (!url || /[?&]uselibpqcompat=true/.test(url)) return url;
  return url.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/, "$1verify-full");
}
