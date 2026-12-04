// quant-reviewer (4-dic): con las cuotas reales que ahora se conservan cuando una pasada no pudo renovarlas,
// un precio puede tener días. Dos caminos lo apostaban: el banco de papel, si la última evaluación (de
// cuando el precio era fresco) seguía valiendo, y una estrategia con `confianza: false`, que no mira la
// capa de confianza. Ninguno apuesta ya un precio más viejo que `abstencion.precioViejoHoras` (6 h).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb } = await import('../db.ts');
const { place } = await import('./bankroll.ts');
const { crearEstrategia, colocarEstrategias } = await import('../estrategias/index.ts');

const db = getDb();
const H = 3_600_000;
const ahora = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const INICIO = iso(ahora + 24 * H);

// Baloncesto: precio de hace 72 h, y una evaluación BET de dos minutos después (cuando era fresco).
db.prepare(
  `INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at)
   VALUES ('viejo-bb', 'nba', ?, 'Lakers', 'Celtics', 'lal', 'bos', 2.2, 1.75, 8, 'live', ?)`,
).run(INICIO, iso(ahora - 72 * H));
db.prepare(
  `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name,
     prob_home, market_prob_home, reliability, predicted_at)
   VALUES ('nba|lal|bos|viejo', 'nba', 'viejo-bb', ?, 'lal', 'bos', 'Lakers', 'Celtics', 0.55, 0.44, 'high', ?)`,
).run(INICIO, iso(ahora - 73 * H));
db.prepare(
  `INSERT INTO prediction_assessments (sport, match_key, event_id, commence_time, assessed_at, probs, decision, selection, odds, edge,
     stake_factor, confidence, data_quality, uncertainty_pp, stability, stability_pp, disagreement, disagreement_pp, market_quality,
     edge_vanish, ood, regime, reasons, model_version)
   VALUES ('basketball', 'nba|lal|bos|viejo', 'viejo-bb', ?, ?, '[0.55,0.45]', 'BET', 0, 2.2, 0.21, 1, 'ALTA', 90, 3, 'ALTA', 2, 'SIN COMPONENTES', 0, 'ALTA', 0.1, '[]', 'temporada', '[]', 'b')`,
).run(INICIO, iso(ahora - 72 * H + 2 * 60_000));

test('el banco de papel no apuesta un precio de hace 72 h aunque la evaluación de entonces dijera BET', () => {
  place();
  const apuesta = db.prepare("SELECT id FROM paper_bets WHERE event_id = 'viejo-bb'").get();
  assert.equal(apuesta, undefined);
  const senal = db.prepare("SELECT decision, reason FROM edge_signals WHERE event_id = 'viejo-bb' ORDER BY id DESC LIMIT 1").get() as { decision: string; reason: string } | undefined;
  assert.equal(senal?.decision, 'rechazada');
  assert.match(senal!.reason, /precio de hace 72 h/);
});

test('una estrategia que no mira la capa de confianza tampoco apuesta un precio de hace 72 h', () => {
  crearEstrategia({ nombre: 'Sin confianza', deportes: ['basketball'], confianza: false });
  const pasadas = colocarEstrategias(new Date());
  const p = pasadas.find((x) => x.nombre === 'Sin confianza')!;
  assert.ok(p.evaluadas >= 1, 'el partido se evalúa');
  assert.equal(p.colocadas, 0);
  assert.equal(p.rechazos['precio viejo'], 1);
});
