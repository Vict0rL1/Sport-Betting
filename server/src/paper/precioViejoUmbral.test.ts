// quant-reviewer (4-dic): la barrera de precios viejos tiene que ir atada al umbral de la política
// (abstencion.precioViejoHoras, 6 h), no a «72 h es mucho». Un precio de 7 h no se apuesta; uno de 5 h sí,
// en el banco de papel y en una estrategia que no mira la capa de confianza.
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

function partido(id: string, key: string, horas: number, home: string, homeId: string) {
  db.prepare(
    `INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at)
     VALUES (?, 'nba', ?, ?, 'Celtics', ?, 'bos', 2.2, 1.75, 8, 'live', ?)`,
  ).run(id, INICIO, home, homeId, iso(ahora - horas * H));
  db.prepare(
    `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name,
       prob_home, market_prob_home, reliability, predicted_at)
     VALUES (?, 'nba', ?, ?, ?, 'bos', ?, 'Celtics', 0.55, 0.44, 'high', ?)`,
  ).run(key, id, INICIO, homeId, home, iso(ahora - (horas + 1) * H));
  db.prepare(
    `INSERT INTO prediction_assessments (sport, match_key, event_id, commence_time, assessed_at, probs, decision, selection, odds, edge,
       stake_factor, confidence, data_quality, uncertainty_pp, stability, stability_pp, disagreement, disagreement_pp, market_quality,
       edge_vanish, ood, regime, reasons, model_version)
     VALUES ('basketball', ?, ?, ?, ?, '[0.55,0.45]', 'BET', 0, 2.2, 0.21, 1, 'ALTA', 90, 3, 'ALTA', 2, 'SIN COMPONENTES', 0, 'ALTA', 0.1, '[]', 'temporada', '[]', 'b')`,
  ).run(key, id, INICIO, iso(ahora - horas * H + 60_000));
}
partido('siete-h', 'nba|lak|bos|7h', 7, 'Lakers', 'lak');
partido('cinco-h', 'nba|war|bos|5h', 5, 'Warriors', 'war');

test('banco de papel: 7 h no se apuesta (más que el umbral de 6 h); 5 h sí', () => {
  place();
  const apostado = (id: string) => db.prepare('SELECT id FROM paper_bets WHERE event_id = ?').get(id);
  assert.equal(apostado('siete-h'), undefined);
  assert.ok(apostado('cinco-h'), 'un precio de 5 h está dentro del umbral');
  const senal = db.prepare("SELECT reason FROM edge_signals WHERE event_id = 'siete-h' ORDER BY id DESC LIMIT 1").get() as { reason: string };
  assert.match(senal.reason, /precio de hace 7 h \(máximo 6 h\)/);
});

test('estrategia sin capa de confianza: 7 h se rechaza por «precio viejo»; 5 h se apuesta', () => {
  crearEstrategia({ nombre: 'Umbral sin confianza', deportes: ['basketball'], confianza: false });
  const p = colocarEstrategias(new Date()).find((x) => x.nombre === 'Umbral sin confianza')!;
  assert.equal(p.rechazos['precio viejo'], 1);
  assert.equal(p.colocadas, 1);
});
