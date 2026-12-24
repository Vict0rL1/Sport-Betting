// Propuesta 7 del 30-nov: la hora del partido en las apuestas personales (migración v33). Sin enlace a una
// instantánea no se sabía el día del partido y lo pendiente contaba en el tope de CADA día. Con la hora,
// cuenta en el suyo. Lo que falta sigue faltando: sin hora ni enlace, «día desconocido», como antes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb, MIGRACIONES } = await import('../db.ts');
const { createBet, getBet, updateBet } = await import('../bets.ts');
const { parseBet } = await import('./validar.ts');
const { exposicionPersonal } = await import('../staking/contabilidad.ts');
const { importarCsv } = await import('./importar.ts');
const { exportar } = await import('../exports/datasets.ts');

const base = { sport: 'football', event: 'Local Sintético vs Visitante Sintético', market: 'moneyline', selection: 'Local Sintético', odds: 2, stake: 10, currency: 'EUR' };

test('migración 33: la columna existe en el libro mayor, aditiva', () => {
  const m = MIGRACIONES.find((x) => x.version === 33);
  assert.equal(m?.destino, 'ledger');
  const cols = (getDb().prepare("SELECT name FROM ledger.pragma_table_info('bets')").all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes('commence_time'), cols.join(','));
});

test('la API acepta un instante con zona, lo guarda en UTC, y rechaza lo demás con su código', () => {
  const ok = parseBet({ ...base, commence_time: '2026-12-06T21:00:00+01:00' }, false);
  assert.ok('input' in ok);
  assert.equal(ok.input.commence_time, '2026-12-06T20:00:00.000Z');
  // Una fecha que no existe no se corre a otro día (revisión de data-guardian: el 30 de febrero se guardaba como 2 de marzo).
  for (const malo of ['2026-12-06', '2026-12-06T21:00', 'mañana', '2026-13-40T25:00:00Z', 12, '2026-02-30T10:00:00Z', '2026-04-31T23:30:00+02:00', '2026-12-06T21:00:00+25:00']) {
    const r = parseBet({ ...base, commence_time: malo }, false);
    assert.ok('errors' in r, `aceptó ${malo}`);
    assert.equal(r.errors[0].code, 'apuesta.hora-invalida');
  }
  const nulo = parseBet({ commence_time: null }, true);
  assert.ok('input' in nulo && nulo.input.commence_time === null, 'null la quita');
});

test('lo pendiente con hora cuenta en el día de su partido; sin hora, en «sin día» como antes', () => {
  const con = createBet({ ...base, commence_time: '2026-12-06T20:00:00.000Z' });
  createBet({ ...base, stake: 7 });
  assert.equal(getBet(con.id)?.commence_time, '2026-12-06T20:00:00.000Z');
  const e = exposicionPersonal('EUR');
  assert.deepEqual(e.porDia.get('2026-12-06'), { seguro: 1000, maximo: 1000 });
  assert.deepEqual(e.sinDia, { seguro: 700, maximo: 700 });
  // Se corrige y se quita como cualquier otro campo.
  updateBet(con.id, { commence_time: '2026-12-07T20:00:00.000Z' });
  assert.ok(exposicionPersonal('EUR').porDia.has('2026-12-07'));
  updateBet(con.id, { commence_time: null });
  assert.deepEqual(exposicionPersonal('EUR').sinDia, { seguro: 1700, maximo: 1700 });
  getDb().prepare('DELETE FROM bets').run();
});

test('lo pendiente cuenta en la hora apuntada en la apuesta aunque la instantánea enlazada diga otra (un aplazamiento)', () => {
  const db = getDb();
  // Una instantánea enlazada con la hora de cuando se capturó, y la apuesta corregida después.
  db.prepare("INSERT INTO prediction_snapshots (sport, match_key, captured_at, commence_time, outcomes, probs, inputs) VALUES ('football', 'k-aplazado', '2026-12-01T10:00:00Z', '2026-12-06T20:00:00.000Z', '[\"a\",\"b\"]', '[0.5,0.5]', '{}')").run();
  const sid = (db.prepare("SELECT id FROM prediction_snapshots WHERE match_key = 'k-aplazado'").get() as { id: number }).id;
  db.prepare("INSERT INTO bets (created_at, placed_on, sport, event, market, selection, odds, stake, status, currency, snapshot_id, match_key, commence_time) VALUES ('2026-12-01T11:00:00Z', '2026-12-01', 'football', 'A vs B', 'moneyline', 'A', 2, 10, 'pending', 'EUR', ?, 'k-aplazado', '2026-12-13T20:00:00.000Z')").run(sid);
  const e = exposicionPersonal('EUR');
  assert.ok(e.porDia.has('2026-12-13'), 'la hora corregida por la persona manda');
  assert.ok(!e.porDia.has('2026-12-06'));
  db.prepare('DELETE FROM bets').run();
});

test('importar: un settled_at con una fecha que no existe se rechaza, no se corre de día', () => {
  const cab = 'placed_on,sport,event,market,selection,odds,stake,status,currency,settled_at';
  const r = importarCsv(`${cab}\n2026-02-01,football,A vs B,moneyline,A,2,10,won,EUR,2026-02-30T10:00:00Z`, createBet);
  assert.equal(r.importadas, 0);
  assert.equal(r.rechazadas[0]?.errores?.[0]?.campo, 'settled_at');
});

test('el CSV: se exporta y se vuelve a importar; una hora ilegible es un error de su línea', () => {
  createBet({ ...base, commence_time: '2026-12-06T20:00:00.000Z' });
  const ex = exportar('apuestas');
  assert.ok(ex.columnas.includes('commence_time'));
  assert.equal(ex.datos[0].commence_time, '2026-12-06T20:00:00.000Z');
  getDb().prepare('DELETE FROM bets').run();
  const cab = 'placed_on,sport,event,market,selection,odds,stake,status,currency,commence_time';
  const r = importarCsv(`${cab}\n2026-12-01,football,A vs B,moneyline,A,2,10,pending,EUR,2026-12-06T20:00:00Z\n2026-12-01,football,C vs D,moneyline,C,2,10,pending,EUR,el sábado`, createBet);
  assert.equal(r.importadas, 1);
  assert.equal(r.rechazadas[0]?.errores?.[0]?.codigo, 'apuesta.hora-invalida');
  const fila = getDb().prepare('SELECT commence_time FROM bets').get() as { commence_time: string };
  assert.equal(fila.commence_time, '2026-12-06T20:00:00.000Z');
  getDb().prepare('DELETE FROM bets').run();
});
