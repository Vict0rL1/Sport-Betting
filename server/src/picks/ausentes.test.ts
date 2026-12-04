// Destacados, deporte por deporte (4-dic): la lista solo enseñaba NHL y NFL y no decía por qué faltaban
// los demás. La respuesta lleva ahora, para cada uno de los siete deportes, cuántos partidos entran, cuántos
// se quedan fuera y por qué (demostración con la causa de sus cuotas, sin predicción, o ninguno en la ventana).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { mejoresPartidos } = await import('./top.ts');
const { getDb } = await import('../db.ts');
const { recordOddsReason } = await import('../oddsReason.ts');

const db = getDb();
const AHORA = new Date('2026-10-06T12:00:00Z');
const en = (h: number) => new Date(AHORA.getTime() + h * 3_600_000).toISOString();

// Baloncesto: un partido real con predicción → entra.
db.prepare(
  `INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at)
   VALUES ('b1', 'nba', ?, 'Local Sintético', 'Visitante Sintético', 'hl', 'hv', 1.8, 2.1, 8, 'live', ?)`,
).run(en(10), AHORA.toISOString());
db.prepare(
  `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at)
   VALUES ('kb1', 'nba', 'b1', ?, 'hl', 'hv', 'Local Sintético', 'Visitante Sintético', 0.6, 'high', ?)`,
).run(en(10), AHORA.toISOString());

// Fútbol: solo partidos de demostración, y la última ingesta dejó dicho por qué.
const fb = db.prepare(
  `INSERT INTO fb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, odds_home, odds_draw, odds_away, books, source, updated_at)
   VALUES (?, 'epl', ?, 'Demo A', 'Demo B', 'da', 'db', 2, 3, 4, 0, 'fixture', ?)`,
);
fb.run('f1', en(5), AHORA.toISOString());
fb.run('f2', en(30), AHORA.toISOString());
recordOddsReason('fb_', 'presupuesto', 'freno');

// Béisbol: un partido real que todavía no tiene predicción registrada.
db.prepare(
  `INSERT INTO bsb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, odds_home, odds_away, books, source, updated_at)
   VALUES ('s1', 'mlb', ?, 'Local Sintético', 'Visitante Sintético', 'sl', 'sv', 1.9, 1.9, 5, 'live', ?)`,
).run(en(8), AHORA.toISOString());

test('los siete deportes, cada uno con lo suyo, en un orden fijo', () => {
  const r = mejoresPartidos(AHORA, 48);
  assert.deepEqual(r.porDeporte.map((d) => d.sport), ['football', 'basketball', 'baseball', 'nfl', 'tennis', 'nhl', 'ufc']);
  const de = (s: string) => r.porDeporte.find((d) => d.sport === s)!;
  assert.deepEqual(de('basketball'), { sport: 'basketball', incluidos: 1, sinPrediccion: 0, invalidas: 0, demo: 0, motivoCuotas: null, sinDatos: false, calendario: false });
  assert.deepEqual(de('football'), { sport: 'football', incluidos: 0, sinPrediccion: 0, invalidas: 0, demo: 2, motivoCuotas: 'presupuesto', sinDatos: false, calendario: false });
  assert.deepEqual(de('baseball'), { sport: 'baseball', incluidos: 0, sinPrediccion: 1, invalidas: 0, demo: 0, motivoCuotas: null, sinDatos: false, calendario: false });
  assert.deepEqual(de('tennis'), { sport: 'tennis', incluidos: 0, sinPrediccion: 0, invalidas: 0, demo: 0, motivoCuotas: null, sinDatos: false, calendario: false });
});

test('los totales de siempre son la suma de los deportes', () => {
  const r = mejoresPartidos(AHORA, 48);
  const suma = (k: 'incluidos' | 'sinPrediccion' | 'demo' | 'invalidas') => r.porDeporte.reduce((s, d) => s + d[k], 0);
  assert.equal(suma('incluidos'), r.partidos.length);
  assert.equal(suma('sinPrediccion'), r.sinPrediccion);
  assert.equal(suma('demo'), r.demo);
  assert.equal(suma('invalidas'), r.invalidas);
});

test('la ventana cuenta: con 24 h el fútbol de demostración de dentro de 30 h no se cuenta', () => {
  const f = mejoresPartidos(AHORA, 24).porDeporte.find((d) => d.sport === 'football')!;
  assert.equal(f.demo, 1);
});

test('un deporte cuya tabla no se puede leer lo dice, y no deja sin lista a los demás', () => {
  db.exec('ALTER TABLE ufc_upcoming RENAME TO ufc_upcoming_aparte');
  try {
    const r = mejoresPartidos(AHORA, 48);
    assert.equal(r.porDeporte.find((d) => d.sport === 'ufc')!.sinDatos, true);
    assert.equal(r.partidos.length, 1);
  } finally {
    db.exec('ALTER TABLE ufc_upcoming_aparte RENAME TO ufc_upcoming');
  }
});

// quant-reviewer (4-dic): «ningún partido» solo se puede afirmar de un deporte con calendario propio. Los
// demás reciben sus partidos con las cuotas: sin ellas, no se sabe si juegan.
test('la NFL y la NHL tienen calendario propio; los demás dependen de las cuotas', () => {
  const r = mejoresPartidos(AHORA, 48);
  assert.deepEqual(r.porDeporte.filter((d) => d.calendario).map((d) => d.sport), ['nfl', 'nhl']);
});

// quant-reviewer (4-dic): un fallo en UNA fila no es «sin datos del deporte», y no se lleva la fila.
test('una evaluación con razones ilegibles no deja el deporte «sin datos» ni quita el partido', () => {
  db.prepare(
    `INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at)
     VALUES ('b2', 'nba', ?, 'Otro Local Sintético', 'Otro Visitante Sintético', 'ol', 'ov', 1.8, 2.1, 8, 'live', ?)`,
  ).run(en(12), AHORA.toISOString());
  db.prepare(
    `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at)
     VALUES ('kb2', 'nba', 'b2', ?, 'ol', 'ov', 'Otro Local Sintético', 'Otro Visitante Sintético', 0.7, 'high', ?)`,
  ).run(en(12), AHORA.toISOString());
  db.prepare(
    `INSERT INTO prediction_assessments (sport, match_key, event_id, commence_time, assessed_at, probs, decision, selection, odds, edge,
       stake_factor, confidence, data_quality, uncertainty_pp, stability, stability_pp, disagreement, disagreement_pp, market_quality,
       edge_vanish, ood, regime, reasons, model_version)
     VALUES ('basketball', 'kb2', 'e', ?, ?, '[0.7,0.3]', 'NO BET', NULL, NULL, NULL, 0, 'MEDIA', 70, 3, 'ALTA', 2, 'BAJO', 1, 'ALTA', 0, '[]', 'r', 'null', 'v')`,
  ).run(en(12), AHORA.toISOString());
  const r = mejoresPartidos(AHORA, 48);
  const bb = r.porDeporte.find((d) => d.sport === 'basketball')!;
  assert.equal(bb.sinDatos, false);
  assert.equal(bb.incluidos, 2);
  const kb2 = r.partidos.find((p) => p.matchKey === 'kb2')!;
  assert.equal(kb2.confianza?.nivel, 'MEDIA');
  assert.equal(kb2.confianza?.motivo, null);
});
