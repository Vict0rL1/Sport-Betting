// Migración v33 (propuesta 7 del 30-nov): `bets.commence_time`. Aditiva: un libro mayor en v32 con
// apuestas dentro las conserva con la hora a NULL (no se les supone ninguna); reaplicarla no cambia nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb, MIGRACIONES } = await import('../db.ts');
const { migrar } = await import('./migrations.ts');

test('v33: un libro mayor en v32 recibe la columna sin tocar sus apuestas; reaplicarla no cambia nada', () => {
  const db = getDb();
  const columnas = () => (db.prepare('PRAGMA ledger.table_info(bets)').all() as { name: string }[]).map((c) => c.name);
  const disparadores = () => (db.prepare("SELECT count(*) AS n FROM ledger.sqlite_master WHERE type = 'trigger'").get() as { n: number }).n;
  db.prepare("INSERT INTO ledger.bets (created_at, placed_on, sport, event, market, selection, odds, stake, status) VALUES ('2026-11-01T10:00:00Z', '2026-11-01', 'nfl', 'A vs B', 'moneyline', 'A', 2, 10, 'pending')").run();
  db.exec('ALTER TABLE ledger.bets DROP COLUMN commence_time');
  db.exec('DELETE FROM ledger.schema_version WHERE version = 33');
  const antes = disparadores();
  assert.ok(!columnas().includes('commence_time'));
  assert.deepEqual(migrar(db, 'ledger', 'ledger', MIGRACIONES, { ledger: 'ledger', fichero: 'ledger' }), [33]);
  assert.ok(columnas().includes('commence_time'));
  assert.deepEqual({ ...(db.prepare('SELECT event, stake, status, commence_time FROM ledger.bets').get() as object) }, { event: 'A vs B', stake: 10, status: 'pending', commence_time: null });
  assert.equal(disparadores(), antes, 'ningún disparador se toca');
  assert.deepEqual(migrar(db, 'ledger', 'ledger', MIGRACIONES, { ledger: 'ledger', fichero: 'ledger' }), []);
  db.exec('DELETE FROM ledger.bets');
});
