// Data layer. The services only use this small interface, so the same code runs on the database
// inside Cloudflare and on the SQLite that comes with Node.js (used by the automated tests).
//
//   all(sql, params)     -> array of rows
//   get(sql, params)     -> first row or null
//   value(sql, params)   -> first column of the first row or null
//   insert(sql, params)  -> id of the new row
//   run(sql, params)     -> nothing
//   transaction(fn)      -> runs fn; everything is saved, or nothing if fn throws
//
// Every call is synchronous. While one request is inside a transaction no other request can run,
// so "check that the slot is free, then book it" can never be interrupted half way.
import SCHEMA from "./schema.js";

const clean = (params) => params.map((p) => (p === undefined ? null : p));

class Database {
  all(sql, params = []) {
    return this.query(sql, clean(params));
  }

  get(sql, params = []) {
    return this.all(sql, params)[0] ?? null;
  }

  value(sql, params = []) {
    const row = this.get(sql, params);
    return row ? Object.values(row)[0] : null;
  }

  insert(sql, params = []) {
    return this.value(`${sql} RETURNING id`, params);
  }

  run(sql, params = []) {
    this.query(sql, clean(params));
  }

  /** One page of a longer list (S26). */
  paginate(sql, params = [], page = 1, perPage = 20) {
    const total = this.value(`SELECT COUNT(*) FROM (${sql})`, params) ?? 0;
    const items = this.all(`${sql} LIMIT ? OFFSET ?`, [...params, perPage, (page - 1) * perPage]);
    return { items, page, pages: Math.max(1, Math.ceil(total / perPage)), total };
  }
}

/** SQLite storage of a Cloudflare Durable Object. */
export class CloudflareDatabase extends Database {
  constructor(storage) {
    super();
    this.storage = storage;
    storage.sql.exec(SCHEMA);
  }

  query(sql, params) {
    return this.storage.sql.exec(sql, ...params).toArray();
  }

  transaction(fn) {
    return this.storage.transactionSync(fn);
  }
}

/** The SQLite module of Node.js. `sqlite` is an open DatabaseSync. */
export class NodeDatabase extends Database {
  constructor(sqlite) {
    super();
    this.sqlite = sqlite;
    sqlite.exec(SCHEMA);
  }

  query(sql, params) {
    return this.sqlite.prepare(sql).all(...params);
  }

  transaction(fn) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}
