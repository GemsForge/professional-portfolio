/**
 * D1 for tests: the calls this repository uses (prepare, bind, first, all,
 * run, batch) over Node's built-in SQLite, with every migration applied in
 * order. `sqlite` is the database underneath, for checking rows.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dir = new URL('../migrations/', import.meta.url);
/** Every migration's SQL, in order; `before` keeps only the ones that sort before a file name. */
export const migrations = (before = '\uffff') => readdirSync(dir).filter((name) => name.endsWith('.sql') && name < before).sort().map((name) => readFileSync(new URL(name, dir), 'utf8'));

export function fakeD1(sql = migrations()) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const text of sql) sqlite.exec(text);
  const statement = (text, args = []) => ({
    bind: (...values) => {
      if (values.length > 100) throw new Error('D1 allows 100 bound values.');
      return statement(text, values);
    },
    first: async () => sqlite.prepare(text).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(text).all(...args) }),
    run: async () => { const info = sqlite.prepare(text).run(...args); return { meta: { changes: Number(info.changes) } }; },
  });
  return {
    sqlite,
    prepare: (text) => statement(text),
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try { const out = []; for (const s of statements) out.push(await s.run()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}
