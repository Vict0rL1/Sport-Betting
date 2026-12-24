// ui-tester (1-dic): el motivo de un banco de papel sin apuestas llegaba como frase en español y la web
// en inglés lo enseñaba tal cual. Ahora viaja también como código, con el mismo texto de siempre al lado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb } = await import('../db.ts');
const { place, resumen } = await import('./bankroll.ts');

const db = getDb();
const H = 3_600_000;
const ahora = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const INICIO = iso(ahora + 24 * H);

test('sin partidos con cuotas reales: el motivo lleva su código y el texto es el mismo', () => {
  const r = place();
  assert.equal(r.colocadas, 0);
  assert.equal(r.motivoExplicacion?.codigo, 'papel.motivo.sinCuotasReales');
  assert.equal(r.motivoExplicacion?.texto, r.motivo);
  assert.match(r.motivo!, /CUOTAS REALES/);
  const s = resumen(r.motivo, r.motivoExplicacion);
  assert.deepEqual(s.motivoExplicacion, r.motivoExplicacion, 'el resumen que sirve la API lo lleva');
});

test('con un partido evaluado que no pasa: el código dice cuántos, con su plural', () => {
  db.prepare(
    `INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at)
     VALUES ('m1', 'nba', ?, 'Lakers', 'Celtics', 'lal', 'bos', 2.2, 1.75, 8, 'live', ?)`,
  ).run(INICIO, iso(ahora - 30 * 60_000));
  db.prepare(
    `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name,
       prob_home, market_prob_home, reliability, predicted_at)
     VALUES ('nba|lal|bos|m1', 'nba', 'm1', ?, 'lal', 'bos', 'Lakers', 'Celtics', 0.55, 0.44, 'high', ?)`,
  ).run(INICIO, iso(ahora - H));
  const r = place(); // sin evaluación de confianza: no se apuesta (falla cerrada)
  assert.equal(r.colocadas, 0);
  assert.equal(r.motivoExplicacion?.codigo, 'papel.motivo.ningunoPaso');
  assert.deepEqual(r.motivoExplicacion?.params.n, { t: 'int', v: 1 });
  assert.equal(r.motivoExplicacion?.texto, r.motivo);
  assert.match(r.motivo!, /^Se evaluó 1 partido con cuotas reales y no pasó/);
});

test('si no se pueden leer las candidatas: su código lleva el error, y no se apunta ninguna pasada', () => {
  const antes = db.prepare("SELECT value FROM meta WHERE key = 'paper:lastRun'").get() as { value: string } | undefined;
  db.exec('ALTER TABLE bb_upcoming RENAME TO bb_upcoming_aparte');
  try {
    const r = place();
    assert.equal(r.colocadas, 0);
    assert.equal(r.motivoExplicacion?.codigo, 'papel.motivo.errorCandidatas');
    assert.equal(r.motivoExplicacion?.params.error?.t, 'txt');
    assert.match(r.motivo!, /^No pude leer las candidatas: .*bb_upcoming/);
    assert.equal(r.motivoExplicacion?.texto, r.motivo);
  } finally {
    db.exec('ALTER TABLE bb_upcoming_aparte RENAME TO bb_upcoming');
  }
  const despues = db.prepare("SELECT value FROM meta WHERE key = 'paper:lastRun'").get() as { value: string } | undefined;
  assert.deepEqual(despues, antes);
});
