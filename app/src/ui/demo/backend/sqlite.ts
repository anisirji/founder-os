/**
 * A tiny better-sqlite3 look-alike over the official SQLite WebAssembly build (@sqlite.org/sqlite-wasm, oo1 API).
 *
 * The browser demo runs the REAL core (migrations, Drizzle queries, command bus, undo) unchanged: Drizzle's
 * better-sqlite3 driver only needs `prepare(sql).run/all/get/raw()` and `transaction(fn)`, and the migration
 * runner needs `exec`/`prepare`/`transaction`. Everything is synchronous, exactly like better-sqlite3, because the
 * wasm build runs SQLite in the page's own thread (in memory; persistence is a snapshot, see persist.ts).
 */
import type { Database as WasmDb, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

type Row = Record<string, unknown>;
type BindValue = string | number | bigint | null | Uint8Array;

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

function bindable(v: unknown): BindValue {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

/** One statement handle in better-sqlite3 style. Each call prepares, binds, steps and finalizes. */
export class FacadeStatement {
  constructor(
    private readonly owner: SqliteFacade,
    readonly source: string,
    private readonly rawMode = false,
  ) {}

  raw(on = true): FacadeStatement {
    return new FacadeStatement(this.owner, this.source, on);
  }

  run(...params: unknown[]): RunResult {
    this.owner.step(this.source, params, 0, this.rawMode);
    return { changes: this.owner.changes(), lastInsertRowid: this.owner.lastInsertRowid() };
  }

  all(...params: unknown[]): unknown[] {
    return this.owner.step(this.source, params, Infinity, this.rawMode);
  }

  get(...params: unknown[]): unknown {
    return this.owner.step(this.source, params, 1, this.rawMode)[0];
  }

  iterate(...params: unknown[]): IterableIterator<unknown> {
    return this.all(...params)[Symbol.iterator]();
  }
}

type TxFn<A extends unknown[], R> = ((...args: A) => R) & {
  deferred: (...args: A) => R;
  immediate: (...args: A) => R;
  exclusive: (...args: A) => R;
};

export class SqliteFacade {
  readonly open = true;
  private savepoints = 0;

  constructor(
    readonly sqlite3: Sqlite3Static,
    readonly db: WasmDb,
  ) {}

  /** better-sqlite3 throws errors with `code` = 'SQLITE_CONSTRAINT_UNIQUE' etc.; the bus maps those. */
  private wrap<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      const err = e as Error & { resultCode?: number; code?: string };
      if (typeof err.resultCode === 'number' && !err.code) {
        try {
          err.code = this.sqlite3.capi.sqlite3_js_rc_str(err.resultCode) ?? 'SQLITE_ERROR';
        } catch {
          /* keep the error as it is */
        }
      }
      throw err;
    }
  }

  /** Runs one statement; returns up to `limit` rows (objects, or arrays in raw mode). */
  step(source: string, params: unknown[], limit: number, raw: boolean): unknown[] {
    return this.wrap(() => {
      const stmt = this.db.prepare(source);
      try {
        const flat = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
        if (flat.length) stmt.bind(flat.map(bindable));
        const rows: unknown[] = [];
        while (rows.length < limit && stmt.step()) rows.push(raw ? stmt.get([]) : (stmt.get({}) as Row));
        if (limit === 0) while (stmt.step()) void 0;
        return rows;
      } finally {
        stmt.finalize();
      }
    });
  }

  changes(): number {
    return this.db.changes();
  }

  lastInsertRowid(): number | bigint {
    return this.sqlite3.capi.sqlite3_last_insert_rowid(this.db.pointer!) as number | bigint;
  }

  get inTransaction(): boolean {
    return this.sqlite3.capi.sqlite3_get_autocommit(this.db.pointer!) === 0;
  }

  prepare(source: string): FacadeStatement {
    return new FacadeStatement(this, source);
  }

  exec(source: string): this {
    this.wrap(() => this.db.exec(source));
    return this;
  }

  pragma(source: string, opts: { simple?: boolean } = {}): unknown {
    const rows = this.step(`PRAGMA ${source}`, [], Infinity, false) as Row[];
    if (opts.simple) return rows[0] ? Object.values(rows[0])[0] : undefined;
    return rows;
  }

  transaction<A extends unknown[], R>(fn: (...args: A) => R): TxFn<A, R> {
    const make =
      (mode: 'DEFERRED' | 'IMMEDIATE' | 'EXCLUSIVE') =>
      (...args: A): R => {
        if (this.inTransaction) {
          // nested: a savepoint, like better-sqlite3
          const name = `fos_sp_${++this.savepoints}`;
          this.exec(`SAVEPOINT ${name}`);
          try {
            const out = fn(...args);
            this.exec(`RELEASE ${name}`);
            return out;
          } catch (e) {
            this.exec(`ROLLBACK TO ${name}`);
            this.exec(`RELEASE ${name}`);
            throw e;
          }
        }
        this.exec(`BEGIN ${mode}`);
        try {
          const out = fn(...args);
          this.exec('COMMIT');
          return out;
        } catch (e) {
          if (this.inTransaction) this.exec('ROLLBACK');
          throw e;
        }
      };
    const f = make('DEFERRED') as TxFn<A, R>;
    f.deferred = f;
    f.immediate = make('IMMEDIATE');
    f.exclusive = make('EXCLUSIVE');
    return f;
  }

  /** The whole database as SQLite file bytes (for the localStorage snapshot). */
  export(): Uint8Array {
    return this.sqlite3.capi.sqlite3_js_db_export(this.db.pointer!);
  }

  close(): void {
    this.db.close();
  }
}

/** Opens an in-memory database, optionally from a snapshot made by `export()`. */
export function openWasmDatabase(sqlite3: Sqlite3Static, snapshot?: Uint8Array | null): SqliteFacade {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  if (snapshot && snapshot.byteLength) {
    const { capi, wasm } = sqlite3;
    const p = wasm.allocFromTypedArray(snapshot);
    const rc = capi.sqlite3_deserialize(
      db.pointer!,
      'main',
      p,
      snapshot.byteLength,
      snapshot.byteLength,
      capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    db.checkRc(rc);
  }
  const facade = new SqliteFacade(sqlite3, db);
  facade.exec('PRAGMA foreign_keys = ON');
  return facade;
}
